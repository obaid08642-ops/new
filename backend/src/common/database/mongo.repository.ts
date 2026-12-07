import { Document, FilterQuery, Model, UpdateQuery, QueryOptions, ProjectionType, PipelineStage } from 'mongoose';
import { BaseRepository } from './base.repository';

export abstract class MongoRepository<T extends Document> implements BaseRepository<T> {
  constructor(public readonly model: Model<T>) {}

  async create(doc: Partial<T>): Promise<T> {
    const createdDoc = new this.model(doc);
    return createdDoc.save();
  }

  findById(id: string, projection?: ProjectionType<T>, options?: QueryOptions): any {
    return this.model.findById(id, projection, options);
  }

  findOne(filterQuery: FilterQuery<T>, projection?: ProjectionType<T>, options?: QueryOptions): any {
    return this.model.findOne(filterQuery, projection, options);
  }

  distinct(field: string, filterQuery: FilterQuery<T> = {}): any {
    return this.model.distinct(field, filterQuery);
  }

  find(filterQuery: FilterQuery<T>, projection?: ProjectionType<T>, options?: QueryOptions): any {
    return this.model.find(filterQuery, projection, options);
  }

  updateOne(filterQuery: FilterQuery<T>, updateQuery: UpdateQuery<T>, options?: QueryOptions): any {
    // F-A4: this is updateOne — it returns an UpdateResult (matched/modified counts) and
    // fires updateOne middleware, NOT findOneAndUpdate. Callers that need the updated
    // document back use findOneAndUpdate()/updateById() below. (Every in-tree caller of
    // repository.updateOne ignores the result or treats it opaquely — verified by grep.)
    return this.model.updateOne(filterQuery, updateQuery, options as any);
  }

  updateById(id: string, updateQuery: UpdateQuery<T>, options?: QueryOptions): any {
    return this.model.findByIdAndUpdate(id, updateQuery, { new: true, ...options });
  }

  updateMany(filterQuery: FilterQuery<T>, updateQuery: UpdateQuery<T>, options?: QueryOptions): any {
    return this.model.updateMany(filterQuery, updateQuery, options as any);
  }

  findOneAndUpdate(filterQuery: FilterQuery<T>, updateQuery: UpdateQuery<T>, options?: QueryOptions): any {
    return this.model.findOneAndUpdate(filterQuery, updateQuery, options);
  }

  findOneAndDelete(filterQuery: FilterQuery<T>, options?: QueryOptions): any {
    return this.model.findOneAndDelete(filterQuery, options);
  }

  deleteOne(filterQuery: FilterQuery<T>): any {
    return this.model.deleteOne(filterQuery);
  }

  deleteById(id: string): any {
    return this.model.findByIdAndDelete(id);
  }

  deleteMany(filterQuery: FilterQuery<T>): any {
    return this.model.deleteMany(filterQuery);
  }

  insertMany(docs: Partial<T>[], options?: any): any {
    return this.model.insertMany(docs, options);
  }

  softDelete(id: string): any {
    // The AuditPlugin's fields are is_deleted/deleted_at (snake_case) and its
    // query hooks filter on is_deleted — the old write set a camelCase
    // `deletedAt` no schema defines, so "soft-deleted" rows stayed fully
    // visible to every hooked query.
    return this.model.findByIdAndUpdate(id, { is_deleted: true, deleted_at: new Date() }, { new: true });
  }
  
  count(filterQuery?: FilterQuery<T>): any {
    return this.model.countDocuments(filterQuery || {});
  }
  
  countDocuments(filterQuery?: FilterQuery<T>): any {
    return this.model.countDocuments(filterQuery || {});
  }

  exists(filterQuery: FilterQuery<T>): any {
    return this.model.exists(filterQuery);
  }
  
  aggregate(pipeline: PipelineStage[]): any {
    return this.model.aggregate(pipeline);
  }
  
  // For edge cases where services directly used db
  get db(): any {
    return this.model.db;
  }
}
