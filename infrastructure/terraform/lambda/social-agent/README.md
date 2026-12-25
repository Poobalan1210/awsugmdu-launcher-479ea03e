# Social drafting agent: knowledge files

The files the drafting agent reads to write event posts for the social calendar. The agent itself is not built yet.

| File | What it holds | Edit it when |
|---|---|---|
| `knowledge/instructions.md` | Voice, fact rules, channel rules and reply format | Drafts sound wrong |
| `knowledge/schedule.json` | Which posts go out when, by event type, with word limits | You want more, fewer or earlier posts |
| `knowledge/steps.md` | The job of each post, such as launch or one hour before | A kind of post misses its point |
| `knowledge/examples.json` | Past posts, lightly edited, to copy the tone from | A new post works well: add it, remove a weak one |
| `analysis.md` | What the group's history showed | For people only. The agent does not read it |

The posting days and times in `schedule.json` are a starting point based on the group's habits, not proven best times.

## Model

Amazon Ergo 1.0 (`us.amazon.ergo-1.0`), tested on 25 December 2026 with 8 posts from 3 past events that are not in the examples. All 8 followed the rules and invented nothing. Kimi K2.5, DeepSeek V3.2 and Gemma 3 27B each added facts that were not in the event details, so do not fall back to them. If Ergo fails, try again later.

Ergo spends tokens on reasoning before it answers. With a 6,000 token limit, 1 of 8 drafts came back empty, so use `maxTokens: 12000` and retry once if the reply is not valid JSON. Do not send `temperature`; Ergo rejects it.

## Rules for these files

- No members' names, phone numbers or private messages. Do not add the WhatsApp exports to this repository.
- Event speakers belong in the event details, not in these files.

## The code

- `agent.js`: runs when an event with a social media plan is saved, and for the calendar's Rewrite button.
- The plan (which posts, when, which channels, and a note for the agent) is made in the event form: `src/lib/socialPlan.ts`, from `knowledge/schedule.json`.
- `facts.js`: what the agent may say about the event. `draft.js`: the model call and the checks on its text.
- It uses `../social-crud/rules.js`, so both folders are packaged together (`../../social-agent.tf`).
- Tests: `npm test`.
