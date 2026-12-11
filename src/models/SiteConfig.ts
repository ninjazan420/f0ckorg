import mongoose from "mongoose";

const siteConfigSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    value: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
  },
  { timestamps: true }
);

const SiteConfig =
  mongoose.models.SiteConfig ||
  mongoose.model("SiteConfig", siteConfigSchema);

export default SiteConfig;
