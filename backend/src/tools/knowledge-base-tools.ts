import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { vectorStore } from "../db/vector-store.js";

/**
 * Searches the pgvector database for clinic-related information.
 */
export const searchClinicKnowledgeBase = tool(
  async ({ query }) => {
    try {
      const results = await vectorStore.maxMarginalRelevanceSearch(query, {
        k: 3,
        fetchK: 10,
      });
      
      return results
        .map((doc) => doc.pageContent)
        .join("\n\n---\n\n");
    } catch (error) {
      console.error("🚨 Error searching vector store:", error);
      return "I'm sorry, I encountered an error while searching the clinic records. Please ask the user to try again.";
    }
  },
  {
    name: "search_clinic_knowledge_base",
    description: "Search the clinic's knowledge base for policies, services, prices, offers, working hours, location, Google Maps links, and general information. Use this tool BEFORE answering any informational question.",
    schema: z.object({
      query: z.string().describe("The search query to look up in the database. E.g., 'What are the opening hours?'"),
    }),
  }
);

/**
 * Halts execution or logs a request to ask the user for clarification when intent is ambiguous.
 */
export const askUserForClarification = tool(
  async ({ question }) => {
    return `Agent paused to ask user: ${question}`;
  },
  {
    name: "ask_user_for_clarification",
    description: "Use this tool ONLY when the user's request is completely ambiguous and you cannot safely guess what they mean. It will send a message back to the user asking for more precise details.",
    schema: z.object({
      question: z.string().describe("The exact question you want to ask the user to clarify their intent."),
    }),
  }
);
