import { Request, Response } from 'express';
import { agent } from '@/agent/main-agent.js';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { clearThreadHistoryIfExpired } from '@/db/checkpointer.js';

export const handleChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const { message, phone } = req.body;

    if (!message) {
      res.status(400).json({ error: 'Message is required' });
      return;
    }

    // Default thread_id for local testing if phone isn't provided
    const threadId = phone || "default-local-session";

    console.log(`[Session ${threadId}] Processing incoming message...`);
    
    // Clear conversation state if 24 hours have passed, and fetch patient name
    const { cleared, patientName } = await clearThreadHistoryIfExpired(threadId, 24);

    const initialMessages: (HumanMessage | SystemMessage)[] = [];
    if (cleared && patientName) {
      initialMessages.push(new SystemMessage(`[System Note]: Welcome back! The patient's name is ${patientName}. You can greet them by name, but wait for them to state their need.`));
    }
    initialMessages.push(new HumanMessage(message));

    // Stream the graph state to intercept tool calls for intermediate messages
    const stream = await agent.stream(
      { messages: initialMessages },
      { configurable: { thread_id: threadId }, streamMode: "values" }
    );

    let finalReply = "";

    for await (const chunk of stream) {
      // 'chunk.messages' contains the conversation state at this step
      const lastMessage = chunk.messages[chunk.messages.length - 1];

      // Check if the last message was produced by the AI
      if (lastMessage._getType() === "ai") {
        const aiMessage = lastMessage as unknown as Record<string, unknown>; // Cast safely
        const toolCalls = aiMessage.tool_calls as Array<Record<string, unknown>>;
        // If the AI decided to call a tool
        if (Array.isArray(toolCalls) && toolCalls.length > 0) {
          const toolNames = toolCalls.map(t => t.name).join(", ");
          console.log(`[Intermediate Action] AI is running tools: ${toolNames}`);
          
          // 🚀 TODO: In Phase 5 (WhatsApp Integration), we will fire an API request here:
          // sendWhatsAppMessage(phone, "Give me a moment, I'm checking the system for you...");
        } 
        // If the AI is sending regular text (the final answer)
        else if (aiMessage.content) {
          finalReply = typeof aiMessage.content === 'string' 
            ? aiMessage.content 
            : JSON.stringify(aiMessage.content);
        }
      }
    }

    res.json({
      reply: finalReply,
    });
  } catch (error) {
    console.error('Error handling chat:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
};
