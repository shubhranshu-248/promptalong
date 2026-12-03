/** Also the FAQ in the page's structured data (search engines). */
export const FAQ = [
  {
    q: 'Is PromptAlong free?',
    a: 'Yes. There is no sign-up and no payment. Use the free model that runs in your browser, your own key (free tiers from OpenRouter, Groq or Google AI Studio work), or Ollama on your laptop.',
  },
  {
    q: 'Do I need an account?',
    a: 'No. Pick a display name, confirm you are 18 or older, and share the room code or link with your team.',
  },
  {
    q: 'Where does my API key go?',
    a: 'Nowhere but your browser. Calls with your key go straight from your browser to the provider you chose. It never reaches our server, the room or an export.',
  },
  {
    q: 'How many people can be in a room?',
    a: 'Up to 16 at once. The host can add private sessions for smaller groups, up to 24 besides General and the room’s own session.',
  },
  {
    q: 'Which AI models can we use?',
    a: 'Small open models that run in the browser with WebGPU, any OpenAI-compatible provider with your own key (OpenRouter, Groq, Google AI Studio, OpenAI) and Ollama on your own computer.',
  },
  {
    q: 'What happens to a room later?',
    a: 'A room closes after 5 days without use, or when its host ends it. It stays read-only and exportable for 30 days, then it is deleted.',
  },
] as const;
