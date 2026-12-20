import { QueryFilter, UpdateQuery, QueryOptions, Document, ProjectionType, PipelineStage } from 'mongoose';

export interface BaseRepository<T extends Document> {
  create(doc: Partial<T>): Promise<T>;
  findById(id: string, projection?: ProjectionType<T>, options?: QueryOptions): any;
  findOne(filterQuery: QueryFilter<T>, projection?: ProjectionType<T>, options?: QueryOptions): any;
  find(filterQuery: QueryFilter<T>, projection?: ProjectionType<T>, options?: QueryOptions): any;
  updateOne(filterQuery: QueryFilter<T>, updateQuery: UpdateQuery<T>, options?: QueryOptions): any;
  updateById(id: string, updateQuery: UpdateQuery<T>, options?: QueryOptions): any;
  updateMany(filterQuery: QueryFilter<T>, updateQuery: UpdateQuery<T>, options?: QueryOptions): any;
  findOneAndUpdate(filterQuery: QueryFilter<T>, updateQuery: UpdateQuery<T>, options?: QueryOptions): any;
  findOneAndDelete(filterQuery: QueryFilter<T>, options?: QueryOptions): any;
  deleteOne(filterQuery: QueryFilter<T>): any;
  deleteById(id: string): any;
  deleteMany(filterQuery: QueryFilter<T>): any;
  insertMany(docs: Partial<T>[], options?: any): any;
  softDelete(id: string): any;
  count(filterQuery?: QueryFilter<T>): any;
  countDocuments(filterQuery?: QueryFilter<T>): any;
  exists(filterQuery: QueryFilter<T>): any;
  aggregate(pipeline: PipelineStage[]): any;
  readonly db?: any;
}
