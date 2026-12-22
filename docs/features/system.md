# System: apps, tools and switches

## Use

- **Apps**: everything installed, with search; Enter starts the first hit (Mac and Windows).
- **Tools**
  - *Calculator* reads what you would write on paper: `200 + 19%`, `sqrt(2)`, `2pi`, `0xff * 2`, `5!`. Results stay on a tape. Sums work in search (⌘K) as well.
  - *Timer and stopwatch* go by the clock, so they are right after sleep and restarts. A running timer sits in the toolbar and rings anywhere in the app.
  - *Convert*: length, weight, temperature, data, speed, volume, time.
  - *Developer*: JSON, Base64, URL encoding, JWT, SHA hashes, number bases, Unix time, UUIDs, text statistics. Nothing leaves the computer.
- **Control center** (status menu, top right): Wi-Fi, stay awake, split view, screenshot, volume. What a computer does not offer does not appear.
- **Activity**: processor, memory, disks, network; a process can be asked to end.

## Where things are

| What | Where |
| --- | --- |
| Engine and commands | `src-tauri/src/engine/system_controls.rs`, `commands/system_controls_commands.rs` |
| Logic | `src/lib/tools/{calc,units,dev,clock}.ts` (the calculator is a parser; nothing is evaluated as code) |
| Views | `src/components/tools/` |
