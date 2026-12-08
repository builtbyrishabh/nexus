import { ToolCallFilter, type InputProcessor } from "@mastra/core/processors";

import { stripCitations } from "~/server/domain/citations";
import { searchCreatorCatalog } from "~/server/mastra/search-tool";

export const catalogInputProcessors: InputProcessor[] = [
  new ToolCallFilter({ exclude: [searchCreatorCatalog.id] }),
  {
    id: "strip-historical-citations",
    /** Remove markers from the provider prompt while preserving stored answers. */
    processLLMRequest({ prompt }) {
      // The latest user message starts the current answer's tool loop.
      let currentTurnStart = prompt.length;
      while (currentTurnStart > 0 && prompt[currentTurnStart - 1]?.role !== "user") {
        currentTurnStart--;
      }

      return {
        prompt: prompt.map((message, index) =>
          message.role === "assistant" && index < currentTurnStart
            ? {
                ...message,
                content: message.content.map((part) =>
                  part.type === "text"
                    ? { ...part, text: stripCitations(part.text) }
                    : part,
                ),
              }
            : message,
        ),
      };
    },
  },
];
