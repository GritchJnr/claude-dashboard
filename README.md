# Prompt lifecycle dashboard

**See what Claude Code does with your prompt, live, from pressing Enter to the reply.**

Claude Code does a lot between your prompt and its answer. It runs hooks, loads instruction files, sends requests to Claude, runs tools and sends the results back, often several times over. This dashboard draws each step as it happens, with the tokens and cost.

![A prompt travelling through hooks, requests, Claude and tools](docs/journey.gif)

- **Runs on your computer.** It reads the logs Claude Code already keeps and never changes them.
- **Watching uses no tokens.** It only calls Claude if you use the chat.
- **Nothing to install but Node.** There are no packages.

> The pictures here use made-up sessions.

**Contents:** [Install](#install) · [Use it](#use-it) · [What it shows](#what-it-shows) · [How it works](#how-it-works) · [Privacy](#privacy) · [Good to know](#good-to-know) · [Troubleshooting](#troubleshooting)

## Install

You need [Node](https://nodejs.org) 18 or later, and [Claude Code](https://claude.com/claude-code). Then type this inside Claude Code:

```
/plugin install prompt-lifecycle --marketplace GritchJnr/claude-dashboard
```

If it asks you to, type `/reload-plugins`. Restart any other sessions you have open so they're included. Exact timings, permission waits and why each file was loaded are included, with no settings to edit.

## Use it

| Type in Claude Code | |
|---|---|
| `/dashboard` | Starts it in the background and opens it in your browser |
| `/dashboard stop` | Stops it |
| `/dashboard limits` | Shows your plan's 5-hour and weekly percentages |
| `/dashboard limits off` | Turns those off again |

- **No tokens.** The plugin answers these itself, so nothing is sent to Claude. The plugin's one-line description adds about 60 tokens to each session, so you can also just ask Claude to open the dashboard.
- **No window to keep open.** It stops by itself when no page has been open for 30 minutes.
- **If another plugin has a `/dashboard`,** type `/prompt-lifecycle:dashboard`.
- **Plan limits need a status line,** because that's the only place Claude Code shares them. `/dashboard limits` adds one to your `settings.json`, after backing it up. It won't replace one you already have.

**To update it:** type `/plugin`, open the **Marketplaces** tab, choose **gritchjnr**, then **Update marketplace**. You can turn on auto-update there too. The next `/dashboard` opens the new version.

**To remove it:** `/dashboard limits off` if you turned limits on, `/dashboard stop`, then `/plugin uninstall` and choose it from the list. This also deletes what it recorded. Your Claude Code sessions aren't touched.

<details>
<summary><b>Without the plugin</b></summary>

```
git clone https://github.com/GritchJnr/claude-dashboard.git
cd claude-dashboard
node open.js
```

- `node open.js stop` stops it. To run it in a window instead, use `start.cmd` on Windows or `sh start.sh` on macOS and Linux.
- `node demo.js` shows it with made-up sessions, at http://localhost:4518.
- `node install-hooks.js` adds the live details, and `node install-hooks.js --usage` adds plan limits too. Both back up your `settings.json` first.
- To remove it, run `node install-hooks.js --remove`, then delete the folder. Do the same before moving it.

**Switching to the plugin?** Run `node install-hooks.js --remove` first, so nothing runs twice.

</details>

## What it shows

Switch between views in **⚙ Settings → Layout**.

### Journey
Your prompt is the glowing marker, and the view follows it down the line. The columns are you, Claude Code (hooks, context, tools and requests), any proxy you use, and Claude.

Click a box for a summary, or open its full details to see what was sent, what came back and what it cost:

![One request, with its tokens and cost broken down](docs/step.png)

- **Whole session** puts every prompt on one line.
- Click a terminal under **You** to switch to its session.
- Click the **Hooks** heading to see what each hook script does, or **Context** to see which instruction files are included.
- File names in blue open the file. 📂 shows it in its folder.
- If you use Headroom, its step shows what it removed from each request:

![What Headroom did to one request](docs/headroom.png)

### 3D journey
The same journey as a model you can turn. Each section is a see-through bar, and each step is a small sun inside it. Bigger suns added more text to the conversation. Drag to turn it all the way round, even underneath. Scroll to zoom, right-drag to move, and click a sun for its details. **Text** chooses between a short line saying what is happening now, a name on everything, or no text at all. Pointing at a sun always shows its name.

![The journey in 3D, with a bar for each section](docs/3d.gif)

**Straight line** is a second style, chosen at the top right. Your prompt travels down one road. Files and added context fly in from the left as they join the conversation, and each tool lights up on the right as it is called. A file Claude reads appears once the tool that read it has finished. The prompt grows as the conversation does. It works live, in a replay and for a whole session. Both choices are in Settings too.

![The straight line, with files joining on the left and tools on the right](docs/line.gif)

**Speed**, at the bottom of the screen, works in 2D and 3D. At ½× or ¼× the journey moves at a steady pace you can follow, however fast the session is running. It shows how many steps behind you are, finishes one prompt before starting the next, and **Catch up** takes you back to the present.

### Map
Where everything is hosted, and the traffic between it, for every open session at once. Click a box to see what it's doing now and its latest steps. Click a step to open it in the journey.

![The map, with lines lighting up as work happens](docs/map.gif)

### Setup check
Finds how Claude Code is set up on your computer, so the views match it. Click **Check my setup**, or run `node check-setup.js`.

![What the setup check found](docs/setup.png)

It can recognise:
- **Terminals and editors:** Windows Terminal, iTerm2, VS Code, Cursor, JetBrains and others.
- **Proxies and compression:** Headroom, LiteLLM, Claude Code Router and RTK. Any other proxy set in `ANTHROPIC_BASE_URL` is shown as unrecognised.
- **Providers:** Anthropic, Amazon Bedrock, Google Vertex and Microsoft Foundry.
- **Connected tools (MCP)**, and whether each is on your computer, your network or the internet.

Everything it finds is added to the views. Use the button beside each one to remove it. To teach it about another tool, add a line to `TOOLS` in `lib/detect.js`.

### Stats
Cost, tokens, tools and your most expensive prompts for a session, then your use across every session on this computer.

![Session stats](docs/stats.png)

### Savings
Click **💡 Savings** for a ranked list of where tokens and money could be saved over the last 7 or 30 days: long conversations, long command output, large files, returning after the cache has expired, subagents on expensive models, and connected tools or plugins you never use. Each one shows an estimate, what to do, and the steps behind it. Click a step to open it in the journey.

![Where tokens could be saved](docs/savings.png)

It uses fixed rules on your own logs, so it costs no tokens. The estimates overlap, so don't add them together. It can see what something cost, but not whether it was worth it. For the same list in the terminal, run `node savings.js`.

**Before and after** shows whether a change helped. Pick the day you changed something, and it compares the time since then with the same length of time before it, per prompt. In the terminal, use `node savings.js --change=2027-01-15`.

### Chat
Click **💬 Chat** to talk to Claude Code from the page and watch each prompt travel through the journey. Start in any folder you've used Claude Code in before, or continue the session you're looking at. If that session is open in a terminal, you continue in a copy.

- **It uses your plan or API credit**, like any Claude Code session, with your own login, settings and hooks.
- **It asks before acting.** When Claude Code needs permission, the page shows exactly what it wants to do, with **Allow once** and **Don't allow**. Anything your settings already allow runs without asking, as in a terminal. There is no option to skip permissions.
- **Stop** ends a reply early. A chat closes after 10 quiet minutes, and your next message picks it up again.
- While it's open, the chat is listed under **You** as **Dashboard chat**.

To turn chat off, set `LIFECYCLE_CHAT=off` before starting the dashboard.

### Details
Everything as a list: each stage, each request and what filled it, and the files used. You can also look inside a subagent's separate conversation.

![The details view](docs/details.png)

### Also
- **▶ Replay** plays any past session from its first prompt.
- **Light and dark** themes, and costs in £, $ or €.

![The journey in the light theme](docs/light.png)

## How it works

```mermaid
flowchart LR
  CC[Claude Code] -->|writes| L[Session logs]
  CC -->|runs| H[Hooks]
  H -->|write| D[data folder]
  L --> S[server.js]
  D --> S
  S -->|localhost only| B[Your browser]
```

1. Claude Code writes a log of every session in `~/.claude/projects`.
2. `server.js` watches those logs, and `lib/parse.js` turns them into prompts, requests and steps.
3. The hooks note the exact moment things happen. They run in the background and store event names, ids and file paths, never prompt text or file contents.
4. The page updates as new lines appear.

**What happens to a prompt:** prompt → hooks → context → request → thinking → tools → reply. The part from request to tools repeats until Claude is finished. Claude keeps nothing between requests, so the whole conversation is sent each time. That's why long sessions cost more, and why caching matters.

<details>
<summary><b>How costs are worked out</b></summary>

- **API prices:** what the tokens would cost at Anthropic's API prices. These are read from the public pricing page once a day, or when you run `node update-prices.js`. With a subscription, this isn't your bill.
- **Subscription share:** your monthly fee, shared out by how much of your last 30 days of use each prompt was. It only knows about logs on this computer.
- **Background calls:** Claude Code makes small calls that aren't in the logs. The page adds a very rough estimate, which you can turn off.
- **Exchange rates:** from the European Central Bank, through frankfurter.dev.

</details>

<details>
<summary><b>What's in the folder</b></summary>

| | |
|---|---|
| `server.js` | Reads the logs and serves the page |
| `public/` | The page: journey, 3D, map, stats, savings and chat |
| `lib/` | Reading logs, costs, savings, live traffic, setup detection, chat |
| `.claude-plugin/`, `skills/` | What makes it a plugin, and the `/dashboard` command |
| `hooks/` | The scripts Claude Code runs |
| `open.js` | Starts and stops it in the background |
| `install-hooks.js` | Adds or removes the hooks and status line, without the plugin |
| `savings.js` | The savings list, in the terminal |
| `check-setup.js` | The setup check, in the terminal |
| `demo.js` | The dashboard with made-up sessions |
| `data/` | Made on your computer. The plugin keeps it in `~/.claude/plugins/data` instead |

Run the tests with `node --test test/`.

</details>

## Privacy

- The server only answers your own computer. The page shows your full conversations, so don't open its port to others.
- It goes online for two things: Anthropic's pricing page and exchange rates. Nothing about you is sent.
- Chat runs the Claude Code on your computer, which sends your messages to Claude as it does in a terminal. Only this page can start one, and only in folders you've already used. Claude Code doesn't show its "do you trust this folder" question here, so be careful with folders you don't trust.
- The setup check never shows keys or passwords. It looks up the addresses of your connected tools to work out where they're hosted. It only contacts programs on your computer, and a proxy on your own network if your settings use one.
- If you use Headroom, the dashboard asks it every few seconds what it did to recent requests, and keeps the token counts in `data/headroom.jsonl`. No conversation text is kept.
- Clicking a file name opens it only if that session mentions it. Anything that could be a program is shown in its folder, never run.
- **Never share the `data` folder.** It holds your file paths, session ids and spending. Git already ignores it.

## Good to know

- Built and tested on Windows. macOS and Linux should work but haven't been tested, and clicking a file there only opens its folder.
- Token totals are exact. How they split between types is estimated from text length, and marked with ~.
- Requests are shown as Claude Code logged them. A proxy may change them afterwards.
- The log format is internal to Claude Code, so an update could break something until `lib/parse.js` is changed to match.

## Troubleshooting

- **"Port 4517 is in use":** it may already be running, so try http://localhost:4517. `/dashboard` picks the next free port by itself. With `node server.js`, set `PORT` to use another.
- **`/dashboard` isn't found:** type `/reload-plugins`, or start a new session. If it says it didn't start, check that `node --version` works in a terminal.
- **No sessions appear:** send Claude Code a prompt first. If you keep its files somewhere other than `~/.claude`, set `CLAUDE_CONFIG_DIR` to that folder.
- **No plan limits:** type `/dashboard limits`, then send a prompt. They come from Claude Code after its next reply.

---

[MIT licence](LICENSE). An independent project, not made or endorsed by Anthropic.
