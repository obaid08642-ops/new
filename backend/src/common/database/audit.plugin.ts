import { Schema } from 'mongoose';

/** True when any stage of an aggregate pipeline explicitly addresses is_deleted
 *  (in a $match, or in a leading $geoNear's query). An explicit mention is the
 *  caller's stated intent — the hook must not second-guess it. */
function pipelineMentionsIsDeleted(pipeline: any[]): boolean {
  const mentions = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some(mentions);
    return Object.entries(node).some(([key, value]) => key === 'is_deleted' || mentions(value));
  };
  return pipeline.some((stage) => mentions(stage));
}

export function AuditPlugin(schema: Schema, options?: any) {
  schema.add({
    is_deleted: { type: Boolean, default: false },
    deleted_at: { type: Date, default: null },
    created_by: { type: String, default: null },
    updated_by: { type: String, default: null },
  });

  // Soft delete query middleware: unless the query explicitly pins
  // is_deleted:true (an admin deleted-docs view), soft-deleted rows are
  // invisible. updateOne and findOneAndDelete are hooked under the SAME rule
  // as findOneAndUpdate/updateMany — before, an updateOne could happily mutate
  // a soft-deleted row that every read path hid, and findOneAndDelete (and
  // findByIdAndDelete, which routes through it) could physically remove one.
  const types = ['find', 'findOne', 'findOneAndUpdate', 'count', 'countDocuments', 'updateMany', 'updateOne', 'findOneAndDelete'];

  types.forEach((type) => {
    schema.pre(type as any, function(this: any, next: any) {
      // If the query doesn't explicitly ask for deleted docs, filter them out
      if (this.getQuery().is_deleted !== true) {
        this.where({ is_deleted: { $ne: true } });
      }
      next();
    });
  });

  // Aggregates follow the same rule. A pipeline that never mentions
  // is_deleted is narrowed to live docs; a pipeline that pins is_deleted
  // itself (either value — e.g. an admin include-deleted listing) is left
  // exactly as written. A leading $geoNear must stay the first stage, so the
  // condition is merged into its query instead of unshifting a $match.
  schema.pre('aggregate', function(this: any, next: any) {
    const pipeline = this.pipeline();
    if (!pipelineMentionsIsDeleted(pipeline)) {
      const first = pipeline[0];
      if (first && first.$geoNear) {
        first.$geoNear.query = { ...(first.$geoNear.query || {}), is_deleted: { $ne: true } };
      } else {
        pipeline.unshift({ $match: { is_deleted: { $ne: true } } });
      }
    }
    next();
  });

  // deleteOne/deleteMany are deliberately NOT filtered: they are physical
  // removals chosen explicitly by the caller (retention jobs, erasure), and
  // narrowing them would silently strand rows the caller meant to remove.
  // Soft-delete semantics live in the read/update paths above and in
  // MongoRepository.softDelete, which sets is_deleted/deleted_at.

  // Automatically update timestamps if schema has timestamps enabled (Mongoose does this inherently)
  // We can also hook into update to set updated_by if passed in options/context.
}
