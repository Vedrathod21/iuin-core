import { renderControlCenterSections } from './uiSections.js';

export function renderDashboardHtml(): string {
  const sectionsHtml = renderControlCenterSections();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Cloud Dynasty · IUIN Core</title>
  <meta name="description" content="Cloud Dynasty — Beyond Boundaries. Beyond Time. Infinity Universal Intelligence Network (IUIN) core collaborative multi-model intelligence engine." />
  <meta property="og:title" content="Cloud Dynasty · IUIN Core" />
  <meta property="og:description" content="Built on Vision, United by Purpose, Defined by Infinity. Collaborative multi-model intelligence engine." />
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,400;1,600&family=IBM+Plex+Mono:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=Manrope:wght@400;500;600;700&family=Space+Grotesk:wght@500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      /* Core */
      --cd-black: #030509;
      --cd-midnight: #080F1D;
      --cd-surface: #101827;

      /* Typography */
      --cd-ivory: #F4F3EF;
      --cd-muted: #929CAB;
      --cd-silver: #D9E0E8;

      /* Accents */
      --cd-platinum: #AAB7C8;
      --cd-gold: #C8A96B;
      --cd-blue: #315D91;
      --cd-violet: #6550A0;

      /* Borders */
      --cd-border: #252F3D;

      /* Fonts */
      --cd-heading: "Cormorant Garamond", Georgia, serif;
      --cd-display: "Instrument Serif", Georgia, serif;
      --cd-body: "Manrope", -apple-system, BlinkMacSystemFont, sans-serif;
      --cd-nav: "Space Grotesk", -apple-system, BlinkMacSystemFont, sans-serif;
      --cd-label: "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace;

      /* Layout */
      --cd-radius: 14px;
      --cd-section-space: 120px;
      --cd-container: 1440px;

      /* Effects */
      --cd-transition: 400ms ease;
      --cd-shadow: 0 20px 60px #00000055;
    }

    html {
      scroll-behavior: smooth;
      background-color: var(--cd-black);
      color: var(--cd-ivory);
    }

    body {
      font-family: var(--cd-body);
      background-color: var(--cd-black);
      background-image:
        radial-gradient(ellipse 80% 50% at 15% 0%, rgba(49, 93, 145, 0.14) 0%, transparent 60%),
        radial-gradient(ellipse 65% 45% at 88% 12%, rgba(101, 80, 160, 0.10) 0%, transparent 55%),
        linear-gradient(180deg, var(--cd-black) 0%, var(--cd-midnight) 55%, var(--cd-black) 100%);
      color: var(--cd-silver);
      letter-spacing: 0.005em;
    }

    .cd-heading {
      font-family: var(--cd-heading);
      color: var(--cd-ivory);
      letter-spacing: -0.01em;
    }

    .cd-display {
      font-family: var(--cd-display);
      color: var(--cd-silver);
    }

    .cd-nav-font {
      font-family: var(--cd-nav);
    }

    .font-mono-tabular,
    .cd-mono {
      font-family: var(--cd-label);
      font-variant-numeric: tabular-nums;
    }

    .cd-card {
      background: linear-gradient(160deg, rgba(16, 24, 39, 0.88) 0%, rgba(8, 15, 29, 0.92) 100%);
      border: 1px solid var(--cd-border);
      border-radius: var(--cd-radius);
      box-shadow: var(--cd-shadow);
      backdrop-filter: blur(14px);
    }

    .cd-glass-header {
      background: rgba(3, 5, 9, 0.78);
      backdrop-filter: blur(18px);
      border-bottom: 1px solid var(--cd-border);
    }

    .cd-glass-sidebar {
      background: linear-gradient(180deg, rgba(8, 15, 29, 0.96) 0%, rgba(3, 5, 9, 0.98) 100%);
      border-right: 1px solid var(--cd-border);
    }

    .cd-nav-underline {
      position: relative;
      transition: color 180ms ease;
    }
    .cd-nav-underline::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: -4px;
      height: 1px;
      background: linear-gradient(90deg, transparent, var(--cd-platinum), transparent);
      transform: scaleX(0);
      transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .cd-nav-underline:hover::after {
      transform: scaleX(1);
    }

    .nav-item {
      transition: background-color 180ms ease, color 180ms ease, border-color 180ms ease;
      border: 1px solid transparent;
    }
    .nav-item.active {
      background: linear-gradient(90deg, rgba(200, 169, 107, 0.12) 0%, rgba(16, 24, 39, 0.85) 100%);
      border-color: rgba(200, 169, 107, 0.35);
      color: var(--cd-ivory);
    }

    .cd-btn-gold {
      position: relative;
      overflow: hidden;
      background: linear-gradient(135deg, #d7b97e 0%, #C8A96B 52%, #a8884c 100%);
      color: var(--cd-black);
      transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), filter 180ms ease;
    }
    .cd-btn-gold::before {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(110deg, transparent 25%, rgba(244, 243, 239, 0.45) 50%, transparent 75%);
      transform: translateX(-110%);
      transition: transform 550ms ease;
    }
    .cd-btn-gold:hover::before {
      transform: translateX(110%);
    }
    .cd-btn-gold:hover {
      filter: brightness(1.06);
    }

    .cd-btn-metallic {
      border: 1px solid rgba(170, 183, 200, 0.35);
      background: linear-gradient(135deg, rgba(16, 24, 39, 0.9) 0%, rgba(8, 15, 29, 0.9) 100%);
      color: var(--cd-silver);
      transition: border-color 180ms ease, color 180ms ease, background 180ms ease;
    }
    .cd-btn-metallic:hover {
      border-color: var(--cd-gold);
      color: var(--cd-ivory);
    }

    .cd-progress-track {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 2px;
      z-index: 60;
      background: transparent;
      pointer-events: none;
    }
    .cd-progress-bar {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, var(--cd-blue) 0%, var(--cd-gold) 55%, var(--cd-ivory) 100%);
      transition: width 80ms linear;
    }

    .cd-light-realm {
      background: linear-gradient(155deg, var(--cd-ivory) 0%, var(--cd-silver) 100%);
      color: var(--cd-black);
      border-radius: 16px;
      border: 1px solid rgba(170, 183, 200, 0.65);
      box-shadow: 0 24px 70px rgba(0, 0, 0, 0.45);
    }

    .cd-pillar-card {
      background: rgba(16, 24, 39, 0.65);
      border: 1px solid var(--cd-border);
      border-radius: var(--cd-radius);
      transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1), border-color 220ms ease;
    }
    .cd-pillar-card:hover {
      transform: translateY(-2px);
      border-color: rgba(200, 169, 107, 0.45);
    }

    @keyframes cdOrbit {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    .cd-emblem-orbit {
      transform-origin: center;
      animation: cdOrbit 28s linear infinite;
    }

    @keyframes cdFadeIn {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .cd-fade-in {
      animation: cdFadeIn 400ms ease forwards;
    }

    .hidden {
      display: none;
    }

    @media (prefers-reduced-motion: reduce) {
      html {
        scroll-behavior: auto;
      }
      * {
        transition-duration: 0.01ms !important;
        animation-duration: 0.01ms !important;
      }
      .cd-emblem-orbit {
        animation: none !important;
      }
    }
  </style>
</head>
<body class="min-h-screen flex bg-[#030509] text-[#D9E0E8] antialiased">

  <!-- Celestial Scroll Progress Indicator -->
  <div class="cd-progress-track" aria-hidden="true">
    <div id="cdScrollProgress" class="cd-progress-bar"></div>
  </div>

  <!-- Left Sidebar Navigation (15 Modular Views · Cloud Dynasty Architecture) -->
  <aside class="hidden lg:flex lg:flex-col w-64 shrink-0 cd-glass-sidebar sticky top-0 h-screen">
    <div class="h-16 px-5 flex items-center justify-between border-b border-[#252F3D]">
      <a href="/" class="flex items-center gap-2.5 text-sm font-semibold tracking-tight text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded">
        <svg width="24" height="24" viewBox="0 0 32 32" fill="none" aria-hidden="true" class="shrink-0">
          <circle cx="16" cy="16" r="13.5" stroke="#AAB7C8" stroke-opacity="0.35" stroke-width="1" />
          <ellipse cx="16" cy="16" rx="13.5" ry="6.2" transform="rotate(-24 16 16)" stroke="#C8A96B" stroke-width="1.2" class="cd-emblem-orbit" />
          <path d="M16 7.5L21 16L16 24.5L11 16L16 7.5Z" stroke="#F4F3EF" stroke-width="1.25" fill="rgba(200,169,107,0.14)" />
          <circle cx="16" cy="16" r="2" fill="#C8A96B" />
        </svg>
        <span class="cd-heading text-base font-semibold tracking-wide">CLOUD DYNASTY</span>
      </a>
      <span class="text-[10px] font-mono-tabular text-[#C8A96B] whitespace-nowrap shrink-0">IUIN</span>
    </div>

    <div class="px-4 py-4 flex-1 overflow-y-auto space-y-5">
      <div>
        <div class="px-2 mb-1.5 text-[10px] font-mono-tabular uppercase tracking-[0.18em] text-[#929CAB]">01 · Intelligence</div>
        <nav class="space-y-0.5 cd-nav-font">
          <button onclick="switchView('research')" id="nav-research" class="nav-item active w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#F4F3EF] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">01. Collaborative Research</button>
          <button onclick="switchView('network')" id="nav-network" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">02. Interactive Node Mesh</button>
          <button onclick="switchView('knowledge-graph')" id="nav-knowledge-graph" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">03. Knowledge Graph & RAG</button>
          <button onclick="switchView('verification')" id="nav-verification" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">04. Expert Verification & NLI</button>
          <button onclick="switchView('domains')" id="nav-domains" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">05. Departments & Domains</button>
        </nav>
      </div>

      <div>
        <div class="px-2 mb-1.5 text-[10px] font-mono-tabular uppercase tracking-[0.18em] text-[#929CAB]">02 · Sovereignty</div>
        <nav class="space-y-0.5 cd-nav-font">
          <button onclick="switchView('uicp')" id="nav-uicp" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">06. UICP 0.2 & Ed25519 Keys</button>
          <button onclick="switchView('workflows')" id="nav-workflows" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">07. Visual DAG Builder</button>
          <button onclick="switchView('tools')" id="nav-tools" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">08. Sandboxed Tools & WASM</button>
          <button onclick="switchView('models')" id="nav-models" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">09. Model Hub & Telemetry</button>
          <button onclick="switchView('agents')" id="nav-agents" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">10. Multi-Agent Ecosystem</button>
        </nav>
      </div>

      <div>
        <div class="px-2 mb-1.5 text-[10px] font-mono-tabular uppercase tracking-[0.18em] text-[#929CAB]">03 · Dynasty Ops</div>
        <nav class="space-y-0.5 cd-nav-font">
          <button onclick="switchView('marketplace')" id="nav-marketplace" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">11. Compute, DLQ & Market</button>
          <button onclick="switchView('artifacts')" id="nav-artifacts" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">12. Deliverables & S3</button>
          <button onclick="switchView('memory')" id="nav-memory" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">13. Memory & Retention</button>
          <button onclick="switchView('security')" id="nav-security" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">14. RBAC & Prompt Defense</button>
          <button onclick="switchView('developer')" id="nav-developer" class="nav-item w-full text-left px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:bg-[#101827] hover:text-[#F4F3EF] whitespace-nowrap">15. Developer & Cluster</button>
        </nav>
      </div>

      <div class="pt-4 border-t border-[#252F3D] px-2 space-y-1.5">
        <div class="text-[10px] font-mono-tabular uppercase tracking-[0.16em] text-[#C8A96B]">Eternal Design</div>
        <p class="text-[11px] text-[#929CAB] leading-relaxed">
          Beyond Boundaries. Beyond Time. Federated IUIN mesh with UICP 0.2 verification.
        </p>
        <a href="/docs" target="_blank" class="inline-block text-xs text-[#C8A96B] hover:text-[#F4F3EF] transition-colors pt-0.5">
          OpenAPI Specification ↗
        </a>
      </div>
    </div>
  </aside>

  <!-- Main Column -->
  <div class="flex-1 flex flex-col min-w-0">

    <!-- Top Header: Strict 3-Zone Transparent Midnight Glass Bar -->
    <header class="h-16 px-6 cd-glass-header sticky top-0 z-30 flex items-center justify-between gap-8">
      <!-- Zone 1: Custom Silver-White Wordmark (Single Text Element) -->
      <a href="/" class="cd-heading text-lg font-semibold tracking-wide text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded">
        CLOUD DYNASTY
      </a>

      <!-- Zone 2: Minimal Editorial Menu (4-5 single-line links with thin platinum underline) -->
      <nav class="hidden md:flex items-center gap-6 text-xs cd-nav-font text-[#AAB7C8]">
        <button onclick="switchView('network')" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded px-1">Node Mesh</button>
        <button onclick="switchView('knowledge-graph')" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded px-1">Knowledge Graph</button>
        <button onclick="switchView('workflows')" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded px-1">DAG Builder</button>
        <button onclick="switchView('uicp')" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded px-1">UICP 0.2</button>
        <button onclick="switchView('developer')" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C8A96B] rounded px-1">Cluster Ops</button>
      </nav>

      <!-- Zone 3: Primary Action -->
      <div class="flex items-center shrink-0">
        <button onclick="switchView('research'); document.getElementById('taskTitle').focus();" class="cd-btn-gold px-4 py-2 rounded-[10px] text-xs font-semibold tracking-wide whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F4F3EF]">
          New Research Task
        </button>
      </div>
    </header>

    <!-- Context Breadcrumb Strip (Below Header) -->
    <div class="px-6 py-2.5 border-b border-[#252F3D]/70 bg-[#080F1D]/60 flex items-center justify-between gap-4 text-xs">
      <span class="text-[#929CAB] font-mono-tabular truncate" id="breadcrumbLabel">
        Cloud Dynasty · IUIN Core / 01 · Collaborative Research
      </span>
      <span class="hidden sm:inline font-mono-tabular text-[11px] text-[#C8A96B] whitespace-nowrap shrink-0">
        Beyond Boundaries · Beyond Time
      </span>
    </div>

    <!-- Mobile Navigation Strip -->
    <div class="lg:hidden border-b border-[#252F3D] bg-[#080F1D] px-4 py-2 flex items-center gap-2 overflow-x-auto cd-nav-font">
      <button onclick="switchView('research')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#F4F3EF] bg-[#101827] border border-[#252F3D] whitespace-nowrap shrink-0">Research</button>
      <button onclick="switchView('network')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Node Mesh</button>
      <button onclick="switchView('knowledge-graph')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Knowledge Graph</button>
      <button onclick="switchView('verification')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Verification</button>
      <button onclick="switchView('domains')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Domains</button>
      <button onclick="switchView('uicp')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">UICP 0.2</button>
      <button onclick="switchView('workflows')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">DAG Builder</button>
      <button onclick="switchView('tools')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Tools & WASM</button>
      <button onclick="switchView('models')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Models</button>
      <button onclick="switchView('agents')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Agents</button>
      <button onclick="switchView('marketplace')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Compute & Market</button>
      <button onclick="switchView('artifacts')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Artifacts</button>
      <button onclick="switchView('memory')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Memory & Retention</button>
      <button onclick="switchView('security')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Security</button>
      <button onclick="switchView('developer')" class="px-3 py-1.5 rounded-[10px] text-xs font-medium text-[#929CAB] hover:text-[#F4F3EF] whitespace-nowrap shrink-0">Cluster</button>
    </div>

    <!-- Main Content Viewport -->
    <main class="flex-1 max-w-[1440px] w-full mx-auto px-6 py-8 space-y-16 cd-fade-in">
      ${sectionsHtml}

      <!-- THE SEVEN PILLARS OF CLOUD DYNASTY -->
      <section aria-labelledby="pillarsHeading" class="pt-12 border-t border-[#252F3D] space-y-8">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div class="space-y-2 max-w-2xl">
            <div class="text-[11px] font-mono-tabular uppercase tracking-[0.22em] text-[#C8A96B]">04 · Architectural Pillars</div>
            <h2 id="pillarsHeading" class="cd-heading text-3xl sm:text-4xl font-semibold text-[#F4F3EF]" style="text-wrap: balance;">
              The Seven Pillars of Cloud Dynasty
            </h2>
            <p class="text-sm text-[#929CAB] leading-relaxed">
              Eternal · Celestial · Sovereign · Intelligent. Royal in presence. Futuristic in execution. Eternal in identity.
            </p>
          </div>
          <div class="text-xs font-mono-tabular text-[#AAB7C8] whitespace-nowrap">
            Infinite Possibilities · One Eternal Dynasty
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button onclick="switchView('research'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">01 · THE ENTRANCE</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">The Dynasty Begins</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Signature identity, collaborative research entrance, and primary command dispatch.</p>
          </button>

          <button onclick="switchView('domains'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">02 · THE IDENTITY</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">The DNA of a Dynasty</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Five foundational departments, governance offices, and our eternal engineering principles.</p>
          </button>

          <button onclick="switchView('network'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">03 · THE EMPIRE</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">The Ecosystem</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Interconnected node mesh, compute marketplace, and federated divisions.</p>
          </button>

          <button onclick="switchView('workflows'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">04 · THE CREATION</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">Ideas Into Reality</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Visual DAG orchestration, multi-agent critique loops, and WASM execution.</p>
          </button>

          <button onclick="switchView('knowledge-graph'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">05 · THE VISION</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">Beyond the Horizon</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Hybrid vector-graph knowledge topology and infinite cross-domain synthesis.</p>
          </button>

          <button onclick="switchView('verification'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">06 · THE LEGACY</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">Stories That Remain</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Scholarly NLI grounding, verified evidence lineage, and signed archival deliverables.</p>
          </button>

          <button onclick="switchView('developer'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="cd-pillar-card p-5 text-left space-y-2 sm:col-span-2">
            <div class="text-[11px] font-mono-tabular text-[#C8A96B]">07 · THE CONNECTION</div>
            <div class="cd-heading text-xl font-semibold text-[#F4F3EF]">Enter the Dynasty</div>
            <p class="text-xs text-[#929CAB] leading-relaxed">Multi-region cluster operations, OpenAPI specification, live event telemetry, and global ecosystem gateways.</p>
          </button>
        </div>
      </section>

      <!-- 07. THE LIGHT REALM — SIGNATURE CONTRAST SECTION -->
      <section aria-labelledby="lightRealmHeading" class="cd-light-realm p-8 sm:p-12 lg:p-14">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div class="lg:col-span-8 space-y-4">
            <div class="text-[11px] font-mono-tabular uppercase tracking-[0.22em] text-[#315D91] font-semibold">
              A Different Dimension · 05
            </div>
            <h2 id="lightRealmHeading" class="font-serif text-3xl sm:text-4xl lg:text-5xl font-semibold text-[#030509] leading-tight" style="font-family: var(--cd-heading); text-wrap: balance;">
              Not everything extraordinary lives in darkness. <span class="italic font-normal" style="font-family: var(--cd-display);">Some things are born in light.</span>
            </h2>
            <p class="text-sm sm:text-base text-[#1e293b] max-w-2xl leading-relaxed">
              A space dedicated to clarity, imagination and the limitless possibilities of creation — where sovereign intelligence meets effortless architectural precision.
            </p>
          </div>
          <div class="lg:col-span-4 flex lg:justify-end">
            <button onclick="switchView('domains'); window.scrollTo({ top: 0, behavior: 'smooth' });" class="px-6 py-3.5 rounded-[12px] bg-[#030509] hover:bg-[#080F1D] text-[#F4F3EF] text-xs font-mono-tabular tracking-[0.16em] uppercase transition-colors whitespace-nowrap shrink-0">
              DISCOVER THE VISION ↗
            </button>
          </div>
        </div>
      </section>

      <!-- 08. THE DYNASTY MANIFESTO -->
      <section class="pt-4 pb-2 text-center space-y-4">
        <div class="text-[11px] font-mono-tabular uppercase tracking-[0.24em] text-[#C8A96B]">The Dynasty Manifesto</div>
        <div class="cd-heading text-2xl sm:text-3xl font-semibold text-[#F4F3EF] tracking-wide" style="text-wrap: balance;">
          We were never made to fit the sky. <span class="cd-display italic font-normal text-[#AAB7C8]">We were made to redefine infinity.</span>
        </div>
        <div class="text-xs font-mono-tabular uppercase tracking-[0.2em] text-[#929CAB]">
          BUILT ON VISION · UNITED BY PURPOSE · DEFINED BY INFINITY
        </div>
      </section>
    </main>

    <!-- Monumental Dynasty Wordmark Footer -->
    <footer class="border-t border-[#252F3D] bg-[#030509] py-12 px-6">
      <div class="max-w-[1440px] mx-auto space-y-8">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div class="space-y-2">
            <div class="cd-heading text-3xl sm:text-5xl font-semibold tracking-[0.08em] text-[#F4F3EF]">
              CLOUD DYNASTY
            </div>
            <p class="text-xs font-mono-tabular tracking-[0.18em] uppercase text-[#C8A96B]">
              Beyond Boundaries. Beyond Time.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-6 text-xs cd-nav-font text-[#AAB7C8]">
            <a href="/docs" target="_blank" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap">API Docs</a>
            <a href="/openapi.json" target="_blank" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap">OpenAPI JSON</a>
            <a href="/health" target="_blank" class="cd-nav-underline hover:text-[#F4F3EF] whitespace-nowrap">System Health</a>
          </div>
        </div>
        <div class="pt-6 border-t border-[#252F3D]/70 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#929CAB]">
          <span>Cloud Dynasty · Infinity Universal Intelligence Network (IUIN)</span>
          <span class="font-mono-tabular text-[11px]">The Future Has No Ceiling · Where Vision Becomes Legacy</span>
        </div>
      </div>
    </footer>
  </div>

  <script src="/ui-app.js" defer></script>
</body>
</html>`;
}
