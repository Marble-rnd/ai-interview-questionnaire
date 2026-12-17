# TypeScript version

Requires Node 20+.

```bash
npm install
npm test              # all tests
npm run test:basics   # happy paths only
npm run test:races    # races only
npm run test:watch    # re-run on save
npm run typecheck
```

Each event runs to completion before the next one, including any real I/O it waits on, so a database driver works as usual. Don't await the virtual clock inside a handler; schedule later work with `clock.setTimeout`. Add packages with `npm install`.

## Layout

```
src/
  contracts.ts        every message, read model and dependency
  service.ts          <- you build this (createAnswersService)
  client-app.ts       the client app's save logic
  harness/            the simulated world. Don't edit.
    clock.ts          virtual clock: nothing happens until a test advances time
    network.ts        delays, reorders and retries client requests
    ai-extractor.ts   slow, repeating AI callbacks
    drafting.ts       slow, repeating, reordering draft callbacks; renderDraft()
    world.ts          wires it all and checks the invariants after every event
test/
  helpers.ts
  basics.test.ts
  races.test.ts
```

## Reading a test

```ts
w.network.plan([900], [40]);                  // 1st request takes 900 ms, 2nd takes 40 ms
w.client.type('employerName', 'Riverbend Family Clinc');
await w.advance(500);                          // 500 ms of virtual time pass
w.client.type('employerName', 'Riverbend Family Clinic');
await w.settle();                              // run until nothing is left in flight
expect((await w.clientView()).answers.employerName).toBe('Riverbend Family Clinic');
```

To see what happened in order, print `w.clock.log` in a test.
