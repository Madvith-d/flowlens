# FlowLens sample project

A deliberately small but representative Python codebase for exercising the
complete FlowLens analysis workflow (ZIP upload, analysis, overview,
progressive graph navigation, impact analysis, source evidence, and
Markdown reports). ZIP this directory and upload it through the FlowLens
project workspace.

## Layout and what each part exercises

| File | What it demonstrates in FlowLens |
|---|---|
| `app/pricing.py` | Leaf dependency module (`TAX_RATE`, `discount_rate`) |
| `app/cart.py` | Dependency hotspot: `calculate_total` ← `checkout` ← `submit_order` ← `handle_order` ← `main` (5-level upstream chain) |
| `app/orders.py` | Module-alias calls (`cart.calculate_total`) and lexical calls |
| `app/models.py` | Base class (`OrderRecord`) inherited across modules |
| `app/validators.py` | Class hierarchy: local inheritance (`CartValidator`/`Validator`), cross-module inheritance (`OrderValidator` ← `OrderRecord`), `self.method()` calls, and inherited-method calls |
| `app/service.py` | A second class hierarchy with a nested function (`Service.run` → `inner`) |
| `app/api.py` | Request layer calling into `orders`, `exporters`, and `validators` |
| `app/main.py` | Entrypoint at the top of the call graph |
| `app/exporters.py`, `app/utils.py` | Cross-module helper usage (`format_currency`) |
| `app/utils.py` (`load_strategy`) | Dynamic dispatch the static resolver cannot see — shows up as an **unresolved reference**, never a guessed edge |
| `app/cycle_a.py`, `app/cycle_b.py` | A deliberate import cycle (cycle-safe traversal) |
| `app/broken.py` | A deliberate syntax error — reported as a diagnostic, never hidden |

## Suggested walkthrough

1. Upload a ZIP of this directory and run the analysis.
2. On the **Overview**: note the resolution quality (unresolved references
   from the dynamic dispatch), the one syntax-error diagnostic, and the
   dependency hotspots.
3. In the **Dependency Graph** (module view): find the `app.cycle_a` ↔
   `app.cycle_b` cycle; drill into `app.validators` (class view) to see
   `OrderValidator` and its external base `app.models:OrderRecord`.
4. Drill into `OrderValidator` (function view): `is_paid` and the
   inherited `to_dict` appear together.
5. Select `app.cart:calculate_total`, run **upstream** impact: four affected
   symbols up to 4 hops away, with complete step-by-step paths.
6. Open a path step's source location to see the exact line that
   established each dependency, then generate the Markdown report.
