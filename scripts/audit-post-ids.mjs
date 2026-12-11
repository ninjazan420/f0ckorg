#!/usr/bin/env node
/**
 * audit-post-ids.mjs — prüft Drift zwischen Post `id` und `numericId`.
 *
 * Kanonische Regel: URL = post.id, numericId soll id spiegeln.
 * - Default ist DRY-RUN (kein DB-Write).
 * - Mit --fix wird angeglichen (numericId = id), nur mit --yes als Bestätigung.
 * - Mit --json gibt es maschinenlesbaren Output.
 *
 * Nutzung:
 *   node scripts/audit-post-ids.mjs                 # dry-run
 *   node scripts/audit-post-ids.mjs --fix           # zeigt was passieren würde + verlangt --yes
 *   node scripts/audit-post-ids.mjs --fix --yes     # führt Angleichung aus
 *   node scripts/audit-post-ids.mjs --json          # JSON-Output (dry-run)
 *
 * ENV: MONGODB_URI (oder --uri <connstring>)
 */

import mongoose from "mongoose";

const args = process.argv.slice(2);
const wantFix = args.includes("--fix");
const confirmed = args.includes("--yes") || args.includes("-y");
const jsonOut = args.includes("--json");
const uriFlag = args.indexOf("--uri");
const MONGODB_URI =
  (uriFlag !== -1 ? args[uriFlag + 1] : undefined) || process.env.MONGODB_URI;

const log = (...a) => {
  if (!jsonOut) console.log(...a);
};

if (!MONGODB_URI) {
  console.error("Fehler: MONGODB_URI nicht gesetzt (ENV oder --uri <connstring>).");
  process.exit(2);
}

// Minimales Schema — nur was der Audit braucht (keine Hooks aus src/models!).
const auditSchema = new mongoose.Schema(
  { id: Number, numericId: Number, title: String },
  { collection: "posts" },
);
const PostAudit =
  mongoose.models.PostAudit || mongoose.model("PostAudit", auditSchema);

function summarize(docs) {
  const total = docs.length;
  const missingId = docs.filter((d) => d.id == null);
  const missingNumericId = docs.filter((d) => d.numericId == null);
  const divergent = docs.filter(
    (d) => d.id != null && d.numericId != null && d.id !== d.numericId,
  );
  const dupIds = new Map();
  for (const d of docs) {
    if (d.id == null) continue;
    dupIds.set(d.id, (dupIds.get(d.id) || 0) + 1);
  }
  const duplicateIdValues = [...dupIds.entries()]
    .filter(([, n]) => n > 1)
    .map(([v]) => v);
  return { total, missingId, missingNumericId, divergent, duplicateIdValues };
}

async function main() {
  await mongoose.connect(MONGODB_URI, {
    serverSelectionTimeoutMS: 15000,
    socketTimeoutMS: 30000,
  });

  const docs = await PostAudit.find({}, { id: 1, numericId: 1, title: 1 })
    .lean()
    .exec();
  const s = summarize(docs);

  const report = {
    mode: wantFix ? (confirmed ? "fix" : "fix-pending-confirmation") : "dry-run",
    total: s.total,
    divergentCount: s.divergent.length,
    divergentSample: s.divergent.slice(0, 20).map((d) => ({
      _id: String(d._id),
      id: d.id,
      numericId: d.numericId,
      title: d.title,
    })),
    missingIdCount: s.missingId.length,
    missingNumericIdCount: s.missingNumericId.length,
    duplicateIdValues: s.duplicateIdValues,
    fixed: 0,
  };

  if (wantFix && !confirmed) {
    log("ABBRUCH: --fix verlangt zusätzlich --yes (kein DB-Write ausgeführt).");
    log(`Divergente Paare: ${s.divergent.length} von ${s.total}`);
    await mongoose.disconnect();
    if (jsonOut) console.log(JSON.stringify(report, null, 2));
    process.exit(3);
  }

  if (wantFix && confirmed) {
    // Angleichung: numericId = id (kanonisch). Nur wo id vorhanden ist.
    let fixed = 0;
    for (const d of s.divergent) {
      await PostAudit.updateOne(
        { _id: d._id },
        { $set: { numericId: d.id } },
      ).exec();
      fixed++;
    }
    // Posts ohne numericId aber mit id: spiegeln.
    for (const d of s.missingNumericId) {
      if (d.id == null) continue;
      await PostAudit.updateOne(
        { _id: d._id },
        { $set: { numericId: d.id } },
      ).exec();
      fixed++;
    }
    report.fixed = fixed;
    log(`Angeglichen (numericId=id): ${fixed} Dokumente.`);
    if (s.missingId.length > 0) {
      log(
        `HINWEIS: ${s.missingId.length} Posts haben kein id — manuelle Prüfung nötig (_ids in JSON).`,
      );
      report.missingIdSample = s.missingId.slice(0, 20).map((d) => ({
        _id: String(d._id),
        numericId: d.numericId,
        title: d.title,
      }));
    }
  } else {
    log(`Posts gesamt: ${s.total}`);
    log(`Divergent (id !== numericId): ${s.divergent.length}`);
    for (const d of s.divergent.slice(0, 20)) {
      log(`  - _id=${d._id} id=${d.id} numericId=${d.numericId} title=${String(d.title).slice(0, 60)}`);
    }
    if (s.divergent.length > 20)
      log(`  ... und ${s.divergent.length - 20} weitere`);
    log(`Ohne id: ${s.missingId.length} | Ohne numericId: ${s.missingNumericId.length}`);
    log(
      `Duplizierte id-Werte: ${s.duplicateIdValues.length > 0 ? s.duplicateIdValues.join(", ") : "keine"}`,
    );
    log("Dry-run: keine DB-Writes. Mit --fix --yes angleichen (numericId=id).");
  }

  if (jsonOut) console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error("Audit fehlgeschlagen:", e.message);
  process.exit(1);
});
