import mongoose, { Model } from "mongoose";

export interface ISiteSettings extends mongoose.Document {
  featuredPostId: number | null;
  updatedAt: Date;
}

interface SiteSettingsModel extends Model<
  ISiteSettings,
  Record<string, never>,
  Record<string, never>
> {
  getInstance(): Promise<ISiteSettings>;
}

const siteSettingsSchema = new mongoose.Schema(
  {
    featuredPostId: {
      type: Number,
      default: null,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

// Singleton-Pattern: Es gibt immer nur ein Settings-Dokument
siteSettingsSchema.statics.getInstance = async function (
  this: Model<ISiteSettings, Record<string, never>, Record<string, never>>,
) {
  let settings = await this.findOne();
  if (!settings) {
    settings = await this.create({ featuredPostId: null });
  }
  return settings;
};

const SiteSettings =
  mongoose.models.SiteSettings ||
  mongoose.model<ISiteSettings, SiteSettingsModel>(
    "SiteSettings",
    siteSettingsSchema,
  );

export default SiteSettings;
