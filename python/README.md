# Python version

Requires Python 3.11+ and [uv](https://docs.astral.sh/uv/).

```bash
uv sync
uv run pytest                        # all tests
uv run pytest tests/test_basics.py   # happy paths only
uv run pytest tests/test_races.py    # races only
uv run pytest -m "not stretch"       # skip the stretch tests
```

The service is synchronous: the races come from the order of deliveries on the virtual clock, not from threads. If you use a database, use a synchronous driver (for example `sqlite3`, `psycopg`, `pymongo`, `redis`). Add packages with `uv add`.

## Layout

```
src/questionnaire/
  contracts.py        every message, read model and dependency
  service.py          <- you build this (create_answers_service)
  client_app.py       the client app's save logic
  harness/            the simulated world. Don't edit.
    clock.py          virtual clock: nothing happens until a test advances time
    network.py        delays, reorders and retries client requests
    ai_extractor.py   slow, repeating AI callbacks
    drafting.py       slow, repeating, reordering draft callbacks; render_draft()
    world.py          wires it all and checks the invariants after every event
tests/
  conftest.py         the `w` fixture; checks invariants after each test
  helpers.py
  test_basics.py
  test_races.py
```

## Reading a test

```python
w.network.plan([900], [40])          # 1st request takes 900 ms, 2nd takes 40 ms
w.client.type("employerName", "Riverbend Family Clinc")
w.advance(500)                       # 500 ms of virtual time pass
w.client.type("employerName", "Riverbend Family Clinic")
w.settle()                           # run until nothing is left in flight
assert w.client_view()["answers"]["employerName"] == "Riverbend Family Clinic"
```

To see what happened in order, print `w.clock.log` in a test.
