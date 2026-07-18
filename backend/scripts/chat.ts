import * as readline from 'readline';
import { agent } from '@/features/receptionist/agent/graph.js';
import { initializeCheckpointer } from '@/platform/database/checkpointer.js';
import { HumanMessage } from '@langchain/core/messages';
import { extractTextContent } from '@/features/receptionist/agent/formatting.js';
import dotenv from 'dotenv';

dotenv.config();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

// Create a unique thread ID so memory is isolated to this session
const threadId = 'cli-user-' + Math.floor(Math.random() * 10000);

async function startChat() {
  console.log('⏳ Initializing database connection...');
  await initializeCheckpointer();
  
  console.log('\n✅ System Ready!');
  console.log('💬 You are now chatting with the AI Receptionist. Type "exit" or "quit" to stop.');
  console.log(`🧵 Your session ID is: ${threadId} (Memory is active)\n`);

  const askQuestion = () => {
    rl.question('You: ', async (input) => {
      if (input.toLowerCase() === 'exit' || input.toLowerCase() === 'quit') {
        console.log('Goodbye! 👋');
        rl.close();
        process.exit(0);
      }

      if (!input.trim()) {
        askQuestion();
        return;
      }

      try {
        const response = await agent.invoke(
          { messages: [new HumanMessage(input)] },
          { configurable: { thread_id: threadId } }
        );
        
        const lastMessage = response.messages[response.messages.length - 1];
        console.log(`\n🤖 Agent: ${extractTextContent(lastMessage.content)}\n`);
      } catch (error) {
        console.error('❌ Error during chat:', error);
      }

      // Loop back for the next message
      askQuestion(); 
    });
  };

  askQuestion();
}

startChat().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
