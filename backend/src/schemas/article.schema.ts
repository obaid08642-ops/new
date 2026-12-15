import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';

/**
 * M6 / SEO-2 + ER-2: health articles (multilingual content hub).
 * Published articles are auto-indexable via /seo/meta/article/:slug + sitemap.
 */
@Schema({ timestamps: true })
export class Article {
  @Prop({ default: () => randomUUID() }) id: string;
  @Prop({ unique: true }) slug: string;
  @Prop({ required: true, index: 'text' }) title_ar: string;
  @Prop({ index: 'text' }) title_en?: string;
  @Prop() excerpt_ar?: string;
  @Prop() excerpt_en?: string;
  @Prop() body_ar?: string;
  @Prop() body_en?: string;
  @Prop({ index: true }) category?: string; // صحة عامة · أمومة وطفولة · تغذية · أمراض مزمنة · صحة نفسية
  @Prop({ default: [] }) tags: string[];
  // Issues #849 / #861: the pregnancy week (1-42) this article is read in; the maternity hub lists it under "Read this week".
  @Prop({ index: true, min: 1, max: 42 }) pregnancy_week?: number;
  @Prop() cover_image?: string;
  @Prop() author_name?: string;
  @Prop() author_title?: string; // طبيب / أخصائي تغذية / ...
  // P13-R15: medical content trust — a named reviewer with credentials, the
  // review time, and cited references. AI-generated drafts cannot publish
  // until a human reviewer signs them (enforced in ArticlesService.publish).
  @Prop() reviewer_name?: string;
  @Prop() reviewer_credentials?: string; // e.g. استشاري باطنية، رقم الترخيص
  @Prop() reviewed_at?: Date;
  @Prop({ type: [{ label: String, url: String }], default: [] })
  references?: Array<{ label?: string; url?: string }>;
  @Prop({ default: false, index: true }) ai_generated?: boolean;
  @Prop({ default: 'DRAFT', index: true }) status: string; // DRAFT | PUBLISHED
  @Prop({ index: true }) published_at?: Date;
  @Prop() seo_description_ar?: string;
  @Prop() seo_description_en?: string;
  @Prop({ default: 0 }) views: number;
  @Prop({ default: false }) is_deleted: boolean;
  // Market the article belongs to (content is per market + locale). Absent on
  // legacy rows = launch-market content; public reads scope on it.
  @Prop({ index: true }) market_id?: string;
}
export const ArticleSchema = SchemaFactory.createForClass(Article);
ArticleSchema.index({ status: 1, published_at: -1 });
