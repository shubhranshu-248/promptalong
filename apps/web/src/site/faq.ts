/** Also the FAQ in the page's structured data (search engines). */
export const FAQ = [
  {
    q: 'Is PromptAlong free?',
    a: 'Yes. There is no sign-up and no payment. Use the free model that runs in your browser, an API key of any provider (free tiers from OpenRouter, Groq or Google AI Studio work), or Ollama on your laptop.',
  },
  {
    q: 'Do I need an account?',
    a: 'No. Pick a display name, confirm you are 18 or older, and share the room code or link with your team.',
  },
  {
    q: 'Where does my API key go?',
    a: 'It is kept only in the host’s browser. Everyone’s prompts in the room run on it, but nobody else can see it, and it is never in the room or an export. Calls go from that browser to the provider. Some providers do not accept calls from web pages: those pass through our forwarder, which stores nothing.',
  },
  {
    q: 'How many people can be in a room?',
    a: 'Up to 16 at once. The host can add private sessions for smaller groups, up to 24 besides General and the room’s own session.',
  },
  {
    q: 'Which AI models can we use?',
    a: 'Small open models that run in the browser with WebGPU, any provider with an API key (OpenAI, Google, Groq, OpenRouter, Mistral, DeepSeek, xAI and more, or any address that speaks the same format) and Ollama on your own computer.',
  },
  {
    q: 'Does everyone need a key?',
    a: 'No. Only the host adds one. Answers are made in the host’s browser or app, so it has to be open while the room asks.',
  },
  {
    q: 'Can we talk to each other?',
    a: 'Yes. Every session has a voice call for up to 5 people, straight from browser to browser and never recorded. You can also speak a prompt instead of typing it, in Hinglish too.',
  },
  {
    q: 'What happens to a room later?',
    a: 'A room closes after 5 days without use, or when its host ends it. It stays read-only and exportable for 30 days, then it is deleted.',
  },
] as const;
