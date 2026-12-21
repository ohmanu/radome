# Project memory

RADOME indexes the project's code and documentation. Agents search this index instead of reading whole files, so they use less context and all start from the same facts.

- **What is indexed:**
  - Markdown by section;
  - code by symbol (functions, classes, types) in TypeScript, JavaScript, Python, Rust, Go, Java and C#;
  - other files by name.
- **How it searches:** it combines keyword search with search by meaning. The embeddings model (`multilingual-e5-small`) runs on your machine and understands queries in English and Spanish. It downloads once into `%USERPROFILE%\.radome\models`.
- **Where it lives:** in each project's `.radome/memory/`, which is not committed. The index updates by itself when files change.

## Search and read

```powershell
rad memory search "how is an update signed"
rad memory search "PtyHub" --kind symbol
rad memory show docs/adr/0022-instalador-y-actualizaciones.md#decisión
rad memory map         # the project map every agent receives
rad memory stats       # index size, queries and searches with no result
```

In the window, the **MEMORY** tab lets you:

- search, and browse the index by file;
- see which sections the agents read most, and when;
- see in a graph what each section links to and what links to it.

## Remembered facts

Besides the index, the memory keeps **facts**: things worth knowing that are not written in any file.

```powershell
rad memory remember "integration tests need Docker" --evidence docs/dev.md
rad memory recall tests
rad memory promote <fact>
rad memory forget <fact>
```

- A session fact expires after 30 days.
- `promote` makes it a permanent project fact.
- Agents remember things too, so check what they keep from time to time.

## Budget

Each agent can be served up to 20,000 tokens of memory (searches and sections read). Change it with `memory.budget` in [`radome.yaml`](08-configuration.md).

On a machine without the resources for the embeddings model, `memory.embeddings: off` keeps only keyword search.
