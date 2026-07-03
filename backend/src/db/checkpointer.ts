import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { pool } from "./pool.js";

// Initialize the checkpointer using the existing pg connection pool
export const checkpointer = new PostgresSaver(pool);

// A helper function to create the necessary tables in the database
// We will call this when the server starts.
export const initializeCheckpointer = async () => {
  try {
    await checkpointer.setup();
    console.log("✅ Postgres Checkpointer successfully initialized and connected.");
  } catch (error) {
    console.error("❌ Failed to set up Postgres Checkpointer:", error);
  }
};
