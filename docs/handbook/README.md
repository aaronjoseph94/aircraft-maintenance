# Handbook

Everything about the app in one place: what it is, who uses it and how it works. Written for the people who run the organisation and the app, not only developers.

## Where do I start?

| You are                           | Start with                                                                                     | Then                                                                                                                                           |
| --------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| A pilot                           | [Pilot guide](../wiki/Pilot.md)                                                                | [What everyone must know: pilots](1-start-here/must-know.md#pilots)                                                                            |
| A mechanic or inspector           | [Mechanic guide](../wiki/Mechanic.md)                                                          | [Must know: mechanics](1-start-here/must-know.md#mechanics-and-inspectors), [How it works](2-how-it-works/how-it-works.md)                     |
| A Flight Program administrator    | [Administrator guide](../wiki/Administrator.md)                                                | [Must know: administrators](1-start-here/must-know.md#administrators), [Features](2-how-it-works/features.md)                                  |
| An aircraft owner or board member | [Owner and board guide](../wiki/Owner-and-Board.md)                                            | [Must know: aircraft owners and board](1-start-here/must-know.md#owners-and-board-members), [System overview](1-start-here/system-overview.md) |
| The install's administrator       | [Must know: the install's administrator](1-start-here/must-know.md#the-installs-administrator) | [Runbooks](../runbooks/), [Capacity and limits](2-how-it-works/capacity-and-limits.md)                                                         |
| The vendor                        | [Must know: the vendor](1-start-here/must-know.md#the-vendor)                                  | [Runbooks](../runbooks/), [Code structure](6-for-developers/code-structure.md)                                                                 |
| A developer new to the code       | [System overview](1-start-here/system-overview.md)                                             | [Code structure](6-for-developers/code-structure.md), [CONTEXT.md](../../CONTEXT.md), [CONSTRAINTS.md](../../CONSTRAINTS.md)                   |

## The pages

### Using the app

| Page                          | For      | What's in it                                                                                        |
| ----------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| [User guide](../wiki/Home.md) | Everyone | One page per role and per screen; tasks step by step; offline use; the user FAQ and troubleshooting |

### 1. Start here

| Page                                                 | For                          | What's in it                                                                              |
| ---------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------- |
| [What everyone must know](1-start-here/must-know.md) | Everyone                     | The few rules that matter most, by role; what to do if the app is down                    |
| [System overview](1-start-here/system-overview.md)   | Everyone                     | What the app is, who uses it, the parts (diagram), Flight Programs, roles, the data model |
| [FAQ](1-start-here/faq.md)                           | Install administrator, board | Technical questions: editing records, deploys, outages, cost, lifespan                    |
| [Glossary](1-start-here/glossary.md)                 | Everyone                     | Every term the app and these pages use, and the words they avoid, with handbook shorthand |

### 2. How it works

| Page                                                         | For                                              | What's in it                                                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [How it works](2-how-it-works/how-it-works.md)               | Administrators, mechanics, install administrator | The life of a flight, problem report, work order and parts request; the change log; offline; history paging; file links; alerts; sign-in; sign-out |
| [Features](2-how-it-works/features.md)                       | Everyone                                         | Every feature, one line each, linked to its rules                                                                                                  |
| [Capacity and limits](2-how-it-works/capacity-and-limits.md) | Install administrator, board                     | The 20-year measurements, Convex's limits, what still grows, when to look again                                                                    |

### 6. For developers

| Page                                                 | For        | What's in it                                                                                                             |
| ---------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| [Code structure](6-for-developers/code-structure.md) | Developers | The repository map, the layers, how a request flows, the `Backend` interface, key modules, tests, making a change safely |

## Elsewhere in the repository

| Looking for                  | Go to                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| Rules of each feature        | [`docs/*.md`](../), listed in [Features](2-how-it-works/features.md)                              |
| Why something was decided    | [`docs/adr/`](../adr/)                                                                            |
| Step-by-step procedures      | [`docs/runbooks/`](../runbooks/)                                                                  |
| What an error report holds   | [Error reports](../error-reports.md)                                                              |
| Reporting a security problem | [SECURITY.md](../../SECURITY.md)                                                                  |
| Code follow-ups              | [REFACTOR_ROADMAP.md](../../REFACTOR_ROADMAP.md)                                                  |
| The developer's map          | [README](../../README.md), [CONTEXT.md](../../CONTEXT.md), [CONSTRAINTS.md](../../CONSTRAINTS.md) |
