# FlowLens sample project

A deliberately small Python codebase for manually exercising the FlowLens
analysis workflow (ZIP upload, analysis, overview, progressive graph
navigation, impact analysis, source evidence, and reports):

- `app/cart.py` is the dependency hotspot (`calculate_total` is called by
  `checkout`, which is called by `submit_order` in `app/orders.py`).
- `app/service.py` provides a class hierarchy (`Base` / `Service`) with
  methods and a nested function for scoped navigation.
- `app/main.py` ties the modules together at the top of the call graph.

ZIP this directory (excluding this README is fine) and upload it through the
FlowLens project workspace.
