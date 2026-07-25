import * as readline from 'readline';
import { randomUUID } from 'node:crypto';
import { initializeCheckpointer } from '@/platform/database/checkpointer.js';
import { closePool, pool } from '@/platform/database/pool.js';
import type { AIMessage } from '@langchain/core/messages';
import { extractTextContent } from '@/features/receptionist/agent/formatting.js';
import { assertReceptionistV2CatalogReady } from '@/features/catalog/catalog-runtime.js';
import dotenv from 'dotenv';

dotenv.config();

// Keep the interactive development CLI quiet and deterministic by default.
// Server tracing is unchanged; opt in here with CLI_LANGSMITH_TRACING=true.
if (process.env.CLI_LANGSMITH_TRACING !== 'true') {
  process.env.LANGSMITH_TRACING = 'false';
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

// A UUID prevents a new terminal session from reopening an old persisted thread.
const threadId = `cli-user-${randomUUID()}`;
let shuttingDown = false;

const shutdown = async (exitCode = 0) => {
  if (shuttingDown) return;
  shuttingDown = true;
  rl.close();
  try {
    await closePool();
  } catch (error) {
    console.error('Error during database pool shutdown:', error);
    exitCode = 1;
  }
  process.exit(exitCode);
};

async function startChat() {
  console.log('⏳ Initializing database connection...');
  await initializeCheckpointer();
  await pool.query('SELECT 1');
  if (process.env.RECEPTIONIST_V2_ENABLED === 'true') {
    await assertReceptionistV2CatalogReady();
  }
  const { streamReceptionistTurn } = await import(
    '@/features/receptionist/receptionist.service.js'
  );

  console.log('\n✅ System Ready!');
  console.log('💬 You are now chatting with the AI Receptionist. Type "exit" or "quit" to stop.');
  console.log(`🧵 Your session ID is: ${threadId} (Memory is active)\n`);

  const askQuestion = () => {
    rl.question('You: ', async (input) => {
      if (input.toLowerCase() === 'exit' || input.toLowerCase() === 'quit') {
        console.log('Goodbye! 👋');
        await shutdown();
        return;
      }

      if (!input.trim()) {
        askQuestion();
        return;
      }

      try {
        const { stream } = await streamReceptionistTurn({
          text: input,
          threadId,
          tags: ['capability-receptionist-v3', 'cli'],
          metadata: { channel: 'cli' },
        });
        let reply = '';
        for await (const chunk of stream) {
          const lastMessage = chunk.messages.at(-1);
          if (!lastMessage || lastMessage._getType() !== 'ai') continue;
          const aiMessage = lastMessage as AIMessage;
          if (!aiMessage.tool_calls?.length) {
            reply = extractTextContent(aiMessage.content);
          }
        }
        if (!reply) throw new Error('The receptionist completed without a patient reply.');
        console.log(`\n🤖 Agent: ${reply}\n`);
      } catch (error) {
        console.error('❌ Error during chat:', error);
      }

      // Loop back for the next message
      askQuestion();
    });
  };

  askQuestion();
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

startChat().catch(async (err) => {
  console.error('Fatal error:', err);
  await shutdown(1);
});
