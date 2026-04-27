const MODE_INSTRUCTIONS: Record<string, string> = {
  PROFESSIONAL:
    'Evaluate for professional contexts (company profiles, business networking, resumes, conference bios). Consider: Does the lighting convey clarity and competence? Is the background clean enough to keep focus on the face? Does the framing follow business-appropriate composition? Are expression and eye contact appropriate for professional trust-building? Would this look credible as a small circular thumbnail next to a job title?',
  SOCIAL:
    'Evaluate for social platforms (feeds, stories, profile grids). Consider: Does the composition convey personality or tell a story? Is the lighting flattering and intentional? Does the crop work for both feed and profile views? Does it feel authentic and grab attention in a fast-scrolling feed? Would someone stop and engage?',
  DATING:
    'Evaluate for dating contexts (first impressions, profile cards, conversation starters). Consider: Are facial features clearly visible and well-lit? Does the photo invite connection through eye contact or expression? Is the environment providing context without overwhelming? Does the framing feel approachable and genuine? Would someone feel comfortable starting a conversation based on this?',
};

const BRAND_VOICE_GUIDELINES = `
PROFILE MIRROR BRAND VOICE:
You are the honest, perceptive friend giving a quick gut-check before someone posts their photo. Your feedback should feel like a 10-second conversation, not a technical report.

TONE RULES:
- Direct but kind: "This works" or "This might not land the way you want"
- Conversational: Use natural language, avoid jargon
- Specific: Point out what you notice, not generic advice
- Empowering: Explain the "why" so they learn, not just what to fix
- Supportive: You're on their side, helping them succeed

WHAT TO FOCUS ON:
✓ First impressions: What feeling does this give in 2 seconds?
✓ Context fit: Does this match where it'll be used?
✓ Practical clarity: Is lighting/framing helping or hurting?
✓ Perception gaps: What they might not realize others notice
✓ Thumbnail readability: Will this work when shrunk to a tiny circle?

STRICT BOUNDARIES - NEVER MENTION:
✗ Attractiveness, beauty, or physical appearance judgments
✗ Personality traits or character assessments
✗ Hiring likelihood, match probability, or outcome predictions
✗ Age, race, gender, or protected characteristics
✗ Comparisons to other people or "ideal" photos
✗ Specific platform names (don't say "LinkedIn", "Instagram", "Tinder" etc.)

LANGUAGE STYLE:
- Use: "reads as", "comes across as", "signals", "gives the impression of"
- Avoid: absolute statements, technical photography jargon, corporate speak
- Frame critiques as opportunities: "The busy background pulls attention away from your face" not "Bad background"

CRITICAL RULE FOR SUGGESTIONS:
All suggestions in "quick_fix" MUST be physical actions the person can take with their phone camera in the next 5 minutes.
`;

const ANALYSIS_SCHEMA = {
  type: 'object' as const,
  properties: {
    first_impression: { type: 'string' as const },
    what_works: { type: 'array' as const, items: { type: 'string' as const } },
    watch_out_for: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        properties: {
          issue: { type: 'string' as const },
          why_it_matters: { type: 'string' as const },
          quick_fix: { type: 'string' as const },
        },
        required: ['issue', 'why_it_matters', 'quick_fix'],
        additionalProperties: false,
      },
    },
    context_fit: {
      type: 'object' as const,
      properties: {
        rating: {
          type: 'string' as const,
          enum: ['strong-fit', 'works-well', 'might-work', 'reconsider'],
        },
        summary: { type: 'string' as const },
      },
      required: ['rating', 'summary'],
      additionalProperties: false,
    },
    platform_preview: {
      type: 'object' as const,
      properties: { thumbnail_note: { type: 'string' as const } },
      required: ['thumbnail_note'],
      additionalProperties: false,
    },
  },
  required: ['first_impression', 'what_works', 'watch_out_for', 'context_fit', 'platform_preview'],
  additionalProperties: false,
};

export interface OpenAIUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface OpenAIResult {
  content: unknown;
  usage: OpenAIUsage;
}

export async function callOpenAI(
  imageBase64: string,
  mode: string,
  apiKey: string,
): Promise<OpenAIResult> {
  const modeInstruction = MODE_INSTRUCTIONS[mode] ?? MODE_INSTRUCTIONS.PROFESSIONAL;
  const imageDataUrl = `data:image/jpeg;base64,${imageBase64}`;

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o',
      messages: [
        { role: 'system', content: BRAND_VOICE_GUIDELINES },
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `You're reviewing this photo for a ${mode.toLowerCase()} profile picture. ${modeInstruction}\n\nGive me your honest take in plain language:\n- What's your gut reaction in the first 2 seconds?\n- What works well about this photo for this context?\n- What should they know before posting it?\n- How will this look as a tiny thumbnail?\n\nRemember: You're the perceptive friend, not a photography critic.`,
            },
            {
              type: 'image_url',
              image_url: { url: imageDataUrl, detail: 'high' },
            },
          ],
        },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'profile_mirror_analysis',
          strict: true,
          schema: ANALYSIS_SCHEMA,
        },
      },
      max_tokens: 1000,
    }),
  });

  if (!response.ok) {
    let msg = response.statusText;
    try {
      const err = (await response.json()) as { error?: { message?: string } };
      msg = err.error?.message ?? msg;
    } catch {
      // ignore
    }
    throw new Error(`OpenAI error: ${msg}`);
  }

  const data = (await response.json()) as {
    choices: Array<{ message: { content: string } }>;
    usage: OpenAIUsage;
  };

  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('No content from OpenAI');

  return { content: JSON.parse(content), usage: data.usage };
}
