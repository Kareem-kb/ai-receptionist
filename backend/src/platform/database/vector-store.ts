import { OpenAIEmbeddings } from '@langchain/openai';

let embeddings: OpenAIEmbeddings | undefined;

const getEmbeddings = () => {
  embeddings ??= new OpenAIEmbeddings({
    model: 'text-embedding-3-large',
  });
  return embeddings;
};

export const embedKnowledgeQuery = (query: string): Promise<number[]> =>
  getEmbeddings().embedQuery(query);

export const embedKnowledgeDocuments = (documents: string[]): Promise<number[][]> =>
  getEmbeddings().embedDocuments(documents);
