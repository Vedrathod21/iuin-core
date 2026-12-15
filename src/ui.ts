import { renderControlCenterSections } from './uiSections.js';

export function renderDashboardHtml(): string {
  const sectionsHtml = renderControlCenterSections();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>IUIN Core - Cloud Dynasty</title>
  <meta name="description" content="Infinity Universal Intelligence Network (IUIN) core collaborative multi-model intelligence engine." />
  <meta property="og:title" content="IUIN Core - Cloud Dynasty" />
  <meta property="og:description" content="Infinity Universal Intelligence Network (IUIN) core collaborative multi-model intelligence engine." />
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    body {
      font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      background-color: #0b0f17;
      color: #e2e8f0;
    }
    .font-mono-tabular {
      font-family: 'JetBrains Mono', monospace;
      font-variant-numeric: tabular-nums;
    }
    .nav-item.active {
      background-color: #161e2e;
      color: #f8fafc;
    }
    .hidden {
      display: none;
    }
    @media (prefers-reduced-motion: reduce) {
      * {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
    }
  </style>
</head>
<body class="min-h-screen flex bg-[#0b0f17] text-slate-200 antialiased">

  <!-- Left Sidebar Navigation (15 Modular Sections) -->
  <aside class="hidden lg:flex lg:flex-col w-64 shrink-0 border-r border-slate-800/80 bg-[#0e1420] sticky top-0 h-screen">
    <div class="h-16 px-5 flex items-center justify-between border-b border-slate-800/80">
      <a href="/" class="text-sm font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded">
        IUIN Core
      </a>
      <span class="text-[11px] font-mono-tabular text-amber-400 whitespace-nowrap shrink-0">v1.3 · 15-View</span>
    </div>

    <div class="px-4 py-4 flex-1 overflow-y-auto space-y-5">
      <div>
        <div class="px-2 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">Workspace</div>
        <nav class="space-y-0.5">
          <button onclick="switchView('research')" id="nav-research" class="nav-item active w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">01. Collaborative Research</button>
          <button onclick="switchView('network')" id="nav-network" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">02. Interactive Node Mesh</button>
          <button onclick="switchView('knowledge-graph')" id="nav-knowledge-graph" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">03. Knowledge Graph & RAG</button>
          <button onclick="switchView('verification')" id="nav-verification" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">04. Expert Verification & NLI</button>
          <button onclick="switchView('domains')" id="nav-domains" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">05. Departments & Domains</button>
        </nav>
      </div>

      <div>
        <div class="px-2 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">Execution & Protocol</div>
        <nav class="space-y-0.5">
          <button onclick="switchView('uicp')" id="nav-uicp" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">06. UICP 0.2 & Ed25519 Keys</button>
          <button onclick="switchView('workflows')" id="nav-workflows" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">07. Visual DAG Builder</button>
          <button onclick="switchView('tools')" id="nav-tools" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">08. Sandboxed Tools & WASM</button>
          <button onclick="switchView('models')" id="nav-models" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">09. Model Hub & Telemetry</button>
          <button onclick="switchView('agents')" id="nav-agents" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">10. Multi-Agent Ecosystem</button>
        </nav>
      </div>

      <div>
        <div class="px-2 mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500">Operations & Governance</div>
        <nav class="space-y-0.5">
          <button onclick="switchView('marketplace')" id="nav-marketplace" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">11. Compute, DLQ & Market</button>
          <button onclick="switchView('artifacts')" id="nav-artifacts" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">12. Deliverables & S3</button>
          <button onclick="switchView('memory')" id="nav-memory" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">13. Memory & Retention</button>
          <button onclick="switchView('security')" id="nav-security" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">14. RBAC & Prompt Defense</button>
          <button onclick="switchView('developer')" id="nav-developer" class="nav-item w-full text-left px-3 py-1.5 rounded-md text-xs font-medium text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 transition-colors whitespace-nowrap">15. Developer & Cluster</button>
        </nav>
      </div>

      <div class="pt-3 border-t border-slate-800/80 px-2 space-y-1.5">
        <div class="text-xs font-medium text-slate-400">IUIN Architecture</div>
        <p class="text-[11px] text-slate-500 leading-relaxed">
          Federated UICP 0.2 mesh connecting multi-model nodes, visual DAGs, multi-source NLI, and multi-region ops.
        </p>
        <a href="/docs" target="_blank" class="inline-block text-xs text-amber-400 hover:underline pt-0.5">
          OpenAPI Specification ↗
        </a>
      </div>
    </div>
  </aside>

  <!-- Main Column -->
  <div class="flex-1 flex flex-col min-w-0">

    <!-- Top Header -->
    <header class="h-16 px-6 border-b border-slate-800/80 bg-[#0b0f17]/95 backdrop-blur sticky top-0 z-30 flex items-center justify-between gap-8">
      <div class="flex items-center gap-3 min-w-0">
        <span class="lg:hidden text-sm font-semibold text-slate-100 whitespace-nowrap shrink-0">IUIN Core</span>
        <span class="hidden sm:inline text-sm text-slate-400 whitespace-nowrap truncate" id="breadcrumbLabel">
          Infinity Universal Intelligence Network / Collaborative Research
        </span>
      </div>

      <div class="flex items-center gap-6 shrink-0">
        <div class="hidden md:flex items-center gap-4 text-xs text-slate-400">
          <button onclick="switchView('network')" class="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded px-1">Node Mesh</button>
          <button onclick="switchView('knowledge-graph')" class="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded px-1">Knowledge Graph</button>
          <button onclick="switchView('workflows')" class="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded px-1">DAG Builder</button>
          <button onclick="switchView('uicp')" class="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded px-1">UICP 0.2</button>
          <button onclick="switchView('developer')" class="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded px-1">Cluster Ops</button>
        </div>
        <button onclick="switchView('research'); document.getElementById('taskTitle').focus();" class="px-4 py-2 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
          New Research Task
        </button>
      </div>
    </header>

    <!-- Mobile Navigation Strip -->
    <div class="lg:hidden border-b border-slate-800/80 bg-[#0e1420] px-4 py-2 flex items-center gap-2 overflow-x-auto">
      <button onclick="switchView('research')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-200 bg-slate-800 whitespace-nowrap shrink-0">Research</button>
      <button onclick="switchView('network')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Node Mesh</button>
      <button onclick="switchView('knowledge-graph')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Knowledge Graph</button>
      <button onclick="switchView('verification')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Verification</button>
      <button onclick="switchView('domains')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Domains</button>
      <button onclick="switchView('uicp')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">UICP 0.2</button>
      <button onclick="switchView('workflows')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">DAG Builder</button>
      <button onclick="switchView('tools')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Tools & WASM</button>
      <button onclick="switchView('models')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Models</button>
      <button onclick="switchView('agents')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Agents</button>
      <button onclick="switchView('marketplace')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Compute & Market</button>
      <button onclick="switchView('artifacts')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Artifacts</button>
      <button onclick="switchView('memory')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Memory & Retention</button>
      <button onclick="switchView('security')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Security</button>
      <button onclick="switchView('developer')" class="px-3 py-1.5 rounded text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap shrink-0">Cluster</button>
    </div>

    <!-- Main Content Viewport -->
    <main class="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
      ${sectionsHtml}
    </main>

    <footer class="border-t border-slate-800/80 py-5 px-6 text-xs text-slate-500">
      <div class="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
        <span>Infinity Universal Intelligence Network (IUIN) · One Network. Multiple Intelligences. Shared Knowledge.</span>
        <a href="/docs" target="_blank" class="text-slate-400 hover:text-slate-200">API Docs</a>
      </div>
    </footer>
  </div>

  <script src="/ui-app.js" defer></script>
</body>
</html>`;
}
