# How the assistant's answers are shown

PA Studio is meant to be the one place a one-person business runs from. Every answer from the assistant should read
like a short note from a good assistant: the answer first, the detail after, and the numbers easy to find. This
document has two parts. The first sets out how an answer should look. The second describes the JSON the model writes so
the app can show it that way.

Code: `src/platform/assistant-answer.ts` holds the decoder and the prompt text. `src/portal/personal/chat/RichAnswer.tsx`
shows the default element.

## 1. Guidelines for an answer

The person is a busy owner, not an analyst. **Help them act; never hand them research.** Show the result, not the
work: never the tables the assistant read on the way, never its method. The steps it took fold into one line that can
be opened by whoever wants to check.

1. **Lead with the answer.** The first block answers the question ("3 customers owe you ₹12,500"). Detail, reasons and
   next steps come after it.
2. **Short by default.** A plain reply is one paragraph with no heading. Most answers stay under 150 words. An answer is
   longer only when the person asks for detail or a table needs its rows.
3. **Pick the block for the shape of the content, not for decoration.**

   | The content is | Use |
   |---|---|
   | A sentence or two | `paragraph` |
   | Several separate points | `bullets` |
   | Steps that must happen in order | `numbered` |
   | Things to do, or things already done | `checklist` |
   | Rows that share the same fields (customers, orders, tasks) | `table` |
   | The details of one record (one customer, one order) | `facts` |
   | One to four key figures (total owed, orders today) | `stats`, placed before the detail |
   | A warning, a caution, a tip, or something that went wrong | `callout` with a tone |
   | Words someone said or wrote | `quote` |
   | A formula, a code snippet, or text to copy exactly | `code` |
   | Two clearly separate parts | `heading` above each part, or a `divider` between them |

4. **Headings only for structure.** Use a heading when the answer has two or more parts. Never put a heading over a
   one-paragraph reply.
5. **Numbers as people read them.** Money carries its currency and the person's grouping (₹1,25,000). Dates are
   written out ("16 Dec"). A table puts amounts in their own column, so the app can align them.
6. **No dumping.** Never paste tool results whole. Say what matters. One table at most in an answer.
7. **Answer by the kind of question.** A one-person business asks seven kinds of question. Each has one shape:

   | Kind | For example | Shape of the answer |
   |---|---|---|
   | **Who / which / how much** | Who owes me, whom do I owe, which orders are late, what is running low, best sellers, customers not back in 60 days | `stats` (the total and the count), then ONE `table` of the names with the figure that matters, biggest or most urgent first, all rows with `"show": 3` (the top three show; **See all** opens every row with a search), then `actions` |
   | **One record** | Mehta ji's number, where order 42 is | `facts`, then `actions` (call, send the bill) |
   | **Today / this week** | What do I have today, this week's deliveries | One `checklist` in time order, nothing else |
   | **How is it going** | How did this month go | `stats` for sales, costs and profit, each with `change` against the last period and `good`; one line on why; at most one `callout` for what needs attention |
   | **Do something** | Make a bill, send a reminder, "petrol 500", a note | The tool does it (approval card, then the green Done chip); afterwards one short line at most |
   | **Advice** | Should I raise prices? | One line with the answer, then at most three bullets |
   | **A choice** | Which time, which Mehta | The ask tool's choice buttons, never prose |

   Nothing else goes in: no second table, no list of what was checked.
8. **End with the next step, as buttons.** When there is a clear next step, the answer ends with an `actions` block:
   one to three buttons. Each has a short label and `say`, the exact request it sends for the person ("Send Sharma a
   payment reminder for ₹8,000"). Only the latest answer's buttons work, and not while something runs or waits.
9. **Plain words.** Never name tools, functions, tables' internal names or JSON fields to the person.
10. **Emphasis is rare.** Bold at most a few words per block, usually the figure or the name that matters.
11. **One answer, one board.** Everything the person needs to read sits in one answer, in reading order.

## 2. The JSON answer

The model writes every answer to the person as one JSON object and nothing else:

```json
{
  "ui": "rich",
  "blocks": [
    { "type": "stats", "items": [{ "label": "Owed to you", "value": "₹14,750" }, { "label": "Customers", "value": "4" }] },
    { "type": "table", "caption": "Who owes you", "columns": ["Customer", "Owes"], "show": 3,
      "rows": [["Sharma", "₹8,000"], ["Mehta ji", "₹4,500"], ["Gupta", "₹1,500"], ["Rao", "₹750"]] },
    { "type": "paragraph", "text": "Sharma is two weeks late." },
    { "type": "actions", "items": [{ "label": "Remind Sharma", "say": "Send Sharma a payment reminder for ₹8,000" }] }
  ]
}
```

- **`ui`** names the UI element that shows the answer. `rich` is the default: a board of formatted text with
  headings, lists, tables and the other blocks below. It is not a card.
- **`blocks`** are the answer's parts, in reading order.
- **Tool calls do not use this format.** They stay as they are. So does the bare word `CANNOT`, which the run loop
  understands.

### The blocks of `rich`

| type | fields | shown as |
|---|---|---|
| `heading` | `text`, `level` 1 to 3 (default 2) | a bold title |
| `paragraph` | `text` | body text; line breaks are kept |
| `bullets` | `items`: strings, or `{text, items}` for one nested level | a bulleted list in the accent colour |
| `numbered` | `items`, same as bullets | a numbered list |
| `checklist` | `items`: `{text, done}` | ticks; done items are struck through |
| `table` | `columns`, `rows` (arrays, or objects keyed by column), `caption`, `show` | a rounded table; number columns set right. With `show`, only the first rows, and **See all N** opens every row with a search |
| `facts` | `items`: `{label, value}` (an object of label: value also works) | a two-column list of label and value |
| `stats` | `items`: `{label, value, note, change, good}`, up to 8 | figure tiles in the accent colour; `change` ("+12%") is a green or red badge, by `good` (or by its sign when `good` is missing) |
| `callout` | `tone` (info, success, warning, danger), `title`, `text` | a tinted note with an icon |
| `quote` | `text`, `by` | an indented quote |
| `code` | `text`, `language` | monospace, scrolls sideways |
| `divider` | none | a thin rule |
| `actions` | `items`: `{label, say}`, up to 3 | round buttons; a click sends `say` as the person's message |

Inside any text field: `**bold**`, `*italic*`, `` `code` ``, `[label](link)`. A link goes only to a help topic of the
app or to an http(s) page; anything else is shown as plain text.

### How the app reads it (the decoder)

- **Forgiving.** A code fence around the JSON is removed. Names that models often use instead are accepted (`list`,
  `ul`, `h2`, `text`, `note`, `alert`, `keyvalue`, `figures`). A plain string in `blocks` becomes a paragraph.
- **Strict about what is shown.** Fields the decoder does not know are dropped. A block of an unknown type keeps only
  its text, as a paragraph. A block with nothing to show is dropped.
- **Size limits:** 40 blocks; 40 list items with 12 nested items each; tables of 8 columns and 200 rows, 300 characters
  a cell; 4,000 characters of text a block; 8,000 for code.
- **Stored clean.** The server stores a JSON answer in one checked shape (`normalizeAnswerText`). Text that is not a
  JSON answer is stored as it is.
- **Older answers.** Answers saved before this change are markdown or simple HTML. They are still shown as before.
- **While it streams.** JSON that is still coming in is closed where it stopped (`parsePartialJson`), so blocks appear
  and grow as the model writes them. Until the first block can be read, the live status line stays.
- **Plain text.** Copy, chat titles and feedback use `answerPlainText`: the blocks as plain text, with tables
  tab-separated.

### What the model is told

`ANSWER_FORMAT_PROMPT` is the short form of sections 1 and 2. It goes into the system prompt of every model
(`BASE_SYSTEM` in `run.ts`). The PA Studio AI relay has little room for instructions, so it gets
`ANSWER_FORMAT_SHORT` instead (`RELAY_SYSTEM` in `relay.ts`).

## 3. More elements later

`ui` exists so the model can ask for an element other than the rich board, without changing the envelope. Candidates,
each to be designed with the owner before it is built:

- `table`: a full-width, sortable table for long lists.
- `chart`: bars or a line for figures over time. Today the views of tool results cover this.
- `card`: one record with its actions (call, send a bill).
- `steps`: a guided how-to, one step at a time.
- `compare`: two or three options side by side.

Until an element exists, an answer that names it but has `blocks` is shown as `rich`, so nothing is lost.

## 4. Asking the person (the ask_person tool)

When only the person can tell the assistant something, it asks with a card, never a question in prose.

- **One question:** `kind: "choice"`, 2 to 8 options. An option may carry a `detail` line; then the options show
  as a numbered list, as Claude asks. `multiple: true` picks several. `other` (on by default) adds **Something
  else**, a box for an answer in the person's own words.
- **Several details at once:** `kind: "form"`, up to 8 fields: `text`, `longtext`, `number`, `date`, `time`,
  `select` (a dropdown), `radio` (one of a few, as chips), `multi` (several of a few, as chips), `slider` (`min`,
  `max`, `step`, `unit`, for an amount, a budget or a rating) and `yesno`. `placeholder` shows an example.
- The answer is checked against the card before the model reads it, in plain lines ("Discount: 30% off").

## 5. What the assistant knows about the person

Settings > Your business (and the assistant's own settings) hold three texts in the person's words, sent with every
request, like a CLAUDE.md for the app:

| Text | For | Most characters |
|---|---|---|
| About you | name, how to be addressed, who does what | 1,500 |
| Your business | what is sold or done, where, hours, prices, customers, terms | 4,000 |
| How the assistant should work | standing instructions | 3,000 |

The instructions are followed except where they would break the rules on data, approvals and safety. They go whole
to every model: PA Studio AI (the relay) allows 11,000 characters of rules and texts on both tiers (relay.ts
RELAY_SYSTEM_CHARS), enough for the rules and all three texts at their longest.
