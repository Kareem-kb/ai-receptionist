import { agent } from './agent/main-agent.js';
import { initializeCheckpointer } from './db/checkpointer.js';
import { HumanMessage } from '@langchain/core/messages';
import dotenv from 'dotenv';

dotenv.config();

async function runTests() {
  console.log('⏳ Initializing database checkpointer...');
  await initializeCheckpointer();

  // We use two different thread IDs (acting as two different WhatsApp numbers)
  const user1Thread = 'test-user-123';
  const user2Thread = 'test-user-456';

  console.log('\n======================================================');
  console.log('🧪 TEST 1: User 1 asks a Knowledge Base Question');
  console.log('======================================================');
  const res1 = await agent.invoke(
    { messages: [new HumanMessage('Hi! What services do you offer at the clinic?')] },
    { configurable: { thread_id: user1Thread } }
  );
  console.log('🤖 Agent:', res1.messages[res1.messages.length - 1].content);

  console.log('\n======================================================');
  console.log('🧪 TEST 2: User 1 Checks Availability (Tool Call)');
  console.log('======================================================');
  const res2 = await agent.invoke(
    { messages: [new HumanMessage('Do you have any available slots for Dr. Smith?')] },
    { configurable: { thread_id: user1Thread } }
  );
  console.log('🤖 Agent:', res2.messages[res2.messages.length - 1].content);

  console.log('\n======================================================');
  console.log('🧪 TEST 3: User 2 (Different Thread) Checks Memory Isolation');
  console.log('======================================================');
  const res3 = await agent.invoke(
    { messages: [new HumanMessage("Hi, I'm a new user. What doctor did you just check availability for?")] },
    { configurable: { thread_id: user2Thread } }
  );
  console.log('🤖 Agent:', res3.messages[res3.messages.length - 1].content);
  console.log('👉 Note: The agent should NOT know about Dr. Smith here, because this is a separate thread/session.');

  console.log('\n======================================================');
  console.log('🧪 TEST 4: User 1 Tries to Book (Memory & Multi-turn Tool Call)');
  console.log('======================================================');
  const res4 = await agent.invoke(
    { messages: [new HumanMessage("Great, I'll take the first available slot you just mentioned. My name is Kareem and my phone number is +123456789.")] },
    { configurable: { thread_id: user1Thread } }
  );
  console.log('🤖 Agent:', res4.messages[res4.messages.length - 1].content);
  
  console.log('\n======================================================');
  console.log('🧪 TEST 5: Memory Retention Test for User 1');
  console.log('======================================================');
  const res5 = await agent.invoke(
    { messages: [new HumanMessage("What is my name and phone number?")] },
    { configurable: { thread_id: user1Thread } }
  );
  console.log('🤖 Agent:', res5.messages[res5.messages.length - 1].content);
  console.log('👉 Note: The agent SHOULD remember Kareem and the phone number because of the PostgresSaver memory.');

  console.log('\n✅ All tests finished.');
  process.exit(0);
}

runTests().catch((error) => {
  console.error('❌ Test failed:', error);
  process.exit(1);
});
