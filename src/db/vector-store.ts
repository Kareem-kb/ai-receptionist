import { PGVectorStore } from "@langchain/pgvector";
import type { DistanceStrategy } from "@langchain/pgvector";
import { OpenAIEmbeddings } from "@langchain/openai";
import type { PoolConfig } from "pg";
import * as dotenv from "dotenv";

dotenv.config();

const embeddings = new OpenAIEmbeddings({
  model: "text-embedding-3-large",

});

const config = {
  postgresConnectionOptions: {
    connectionString: process.env.SUPABASE_DATABASE_KEY,
  } as PoolConfig,
  tableName: "clinic_documents",
  columns: {
    idColumnName: "id",
    vectorColumnName: "vector",
    contentColumnName: "content",
    metadataColumnName: "metadata",
  },
  // supported distance strategies: cosine (default), innerProduct, or euclidean
  distanceStrategy: "cosine" as DistanceStrategy,
};

export const vectorStore = await PGVectorStore.initialize(
  embeddings,
  config
);