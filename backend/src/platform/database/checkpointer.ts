import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { pool } from './pool.js';

// Initialize the checkpointer using the existing pg connection pool
export const checkpointer = new PostgresSaver(pool);

// A helper function to create the necessary tables in the database
// We will call this when the server starts.
export const initializeCheckpointer = async () => {
  try {
    await checkpointer.setup();
    await pool.query('SELECT 1 FROM checkpoints LIMIT 1');
    console.log('✅ Postgres Checkpointer successfully initialized and connected.');
  } catch (error) {
    console.error('❌ Failed to set up Postgres Checkpointer:', error);
    throw error;
  }
};

/**
 * Checks if a thread's history is older than maxHours and deletes it if so.
 * Also retrieves the patient's name from previous appointments to maintain a personalized experience
 * even when the immediate conversation state is cleared.
 */
export const clearThreadHistoryIfExpired = async (
  threadId: string,
  maxHours: number = 24,
  customerId?: string
): Promise<{ cleared: boolean; patientName?: string }> => {
  try {
    const config = { configurable: { thread_id: threadId } };
    const stateTuple = await checkpointer.getTuple(config);

    let isNewOrCleared = false;

    if (stateTuple) {
      const lastUpdateTs = stateTuple.checkpoint.ts;
      const lastUpdateDate = new Date(lastUpdateTs);
      const now = new Date();
      const hoursSinceLastUpdate = (now.getTime() - lastUpdateDate.getTime()) / (1000 * 60 * 60);

      if (hoursSinceLastUpdate > maxHours) {
        console.log(
          `[Session ${threadId}] Session expired (last update ${hoursSinceLastUpdate.toFixed(1)} hours ago). Clearing history.`
        );

        await checkpointer.deleteThread(threadId);
        isNewOrCleared = true;
      }
    } else {
      // No existing state means it's effectively a new or already cleared session
      isNewOrCleared = true;
    }

    if (isNewOrCleared) {
      // Try to remember the patient's name from their past bookings
      const res = customerId
        ? await pool.query<{ customer_name_snapshot: string }>(
            `SELECT booking.customer_name_snapshot
           FROM scheduling.bookings AS booking
           WHERE booking.customer_id = $1
             AND booking.customer_name_snapshot IS NOT NULL
           ORDER BY booking.created_at DESC
           LIMIT 1`,
            [customerId]
          )
        : { rows: [] };
      const patientName = res.rows[0]?.customer_name_snapshot;
      return { cleared: true, patientName };
    }

    return { cleared: false };
  } catch (error) {
    console.error(`[Session ${threadId}] Error checking/clearing thread history:`, error);
    // Report the failure instead of { cleared: false }. Those two are
    // indistinguishable to the caller, which reads them as "the session is
    // legitimately still active" and then runs the agent turn against the
    // very history this check exists to clear. A transient database blip
    // would silently defeat session isolation.
    throw error;
  }
};
