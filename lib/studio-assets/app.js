import { u, d, h, A, _, R, S } from "./vendor.js";
function FlagshipIcon({ size = 32 }) {
  return /* @__PURE__ */ u("svg", { class: "flagship", width: size, height: size, viewBox: "0 0 32 32", fill: "none", "aria-hidden": "true", focusable: "false", children: [
    /* @__PURE__ */ u("path", { class: "flagship-tile", d: "M16 0C27 0 32 5 32 16S27 32 16 32 0 27 0 16 5 0 16 0Z" }),
    /* @__PURE__ */ u("circle", { class: "flagship-ring", cx: "16", cy: "16", r: "7.75", "stroke-width": "3.5" }),
    /* @__PURE__ */ u("path", { stroke: "#1A56DB", "stroke-width": "3.5", "stroke-linecap": "round", d: "M16 8.25A7.75 7.75 0 0 1 23.75 16" })
  ] });
}
const PATHS = {
  board: ["M4 4h6v9H4z", "M14 4h6v5h-6z", "M14 13h6v7h-6z", "M4 17h6v3H4z"],
  engine: ["M13 2.5 4 14h7l-1 7.5L20 10h-7z"],
  cycles: ["M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M4 10h16", "M8 3v4", "M16 3v4"],
  queue: ["M9 6h11", "M9 12h11", "M9 18h11", "M4.5 6h.01", "M4.5 12h.01", "M4.5 18h.01"],
  whitepaper: ["M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M14 3v5h5", "M9.5 13h6", "M9.5 17h6"],
  kaizen: ["M4 4v16h16", "M8 15l4-5 3 3 5-6"],
  setup: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M12 3v3", "M12 18v3", "M3 12h3", "M18 12h3", "M5.6 5.6l2.2 2.2", "M16.2 16.2l2.2 2.2", "M5.6 18.4l2.2-2.2", "M16.2 7.8l2.2-2.2"],
  guide: ["M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z", "M12 6.5v13"],
  wraps: ["M4 13l2.5-8h11L20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z", "M4 13h4.5l1.5 2.5h4l1.5-2.5H20"],
  ghost: ["M5 21V11a7 7 0 0 1 14 0v10l-2.4-2-2.3 2-2.3-2-2.3 2-2.3-2z", "M9.5 11h.01", "M14.5 11h.01"],
  sliders: ["M4 7h9", "M17 7h3", "M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", "M4 17h3", "M11 17h9", "M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  sun: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M12 2.5v2", "M12 19.5v2", "M2.5 12h2", "M19.5 12h2", "M5.3 5.3l1.4 1.4", "M17.3 17.3l1.4 1.4", "M5.3 18.7l1.4-1.4", "M17.3 6.7l1.4-1.4"],
  moon: ["M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"],
  eye: ["M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  "panel-left": ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M9.5 4v16"],
  "panel-right": ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M14.5 4v16"],
  help: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M9.5 9.5a2.5 2.5 0 0 1 5 .5c0 1.7-2.5 2-2.5 3.7", "M12 17h.01"],
  play: ["M7 4.5v15l12-7.5z"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  alert: ["M12 4 2.5 20h19z", "M12 10v4.5", "M12 17.3h.01"],
  shield: ["M12 21c4.5-2 7.5-5 7.5-9.5V6L12 3 4.5 6v5.5C4.5 16 7.5 19 12 21z", "M9 11.8l2.2 2.2 4-4.2"],
  close: ["M6 6l12 12", "M18 6 6 18"]
};
function Icon({ name, size = 18, tile, tileSize = 32 }) {
  const svg = /* @__PURE__ */ u(
    "svg",
    {
      class: "ico",
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.75",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
      children: PATHS[name].map((d2) => /* @__PURE__ */ u("path", { d: d2 }, d2))
    }
  );
  return tile ? /* @__PURE__ */ u("span", { class: `icon-tile ${tile}${tileSize === 40 ? " lg" : ""}`, "aria-hidden": "true", children: svg }) : svg;
}
const TAB_GROUPS = [
  {
    title: "Plan & Command",
    tabs: [
      { id: "board", label: "Mission Board", icon: "board" },
      { id: "engine", label: "Live Engine", icon: "engine" },
      { id: "cycles", label: "Cycles & Weeks", icon: "cycles" },
      { id: "queue", label: "Queue", icon: "queue", devOnly: true }
    ]
  },
  {
    title: "Deliver & Health",
    tabs: [
      { id: "workbooks", label: "Whitepaper", icon: "whitepaper" },
      { id: "kaizen", label: "Kaizen", icon: "kaizen" },
      { id: "setup", label: "Setup & Updates", icon: "setup" },
      { id: "guide", label: "Guide", icon: "guide" }
    ]
  }
];
const TABS = TAB_GROUPS.flatMap((group) => group.tabs);
function readSaved(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
  }
}
function readSavedTab() {
  var _a;
  const saved = readSaved("p000-tab");
  return ((_a = TABS.find((tab) => tab.id === saved)) == null ? void 0 : _a.id) ?? "board";
}
function usePref(key, on, off) {
  const [value, setValue] = d(() => document.documentElement.dataset[key] === on);
  return [value, (next) => {
    document.documentElement.dataset[key] = next ? on : off;
    save(`p000-${key}`, next ? on : off);
    setValue(next);
  }];
}
function monogram(name) {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length >= 2 ? words.slice(0, 2).map((word) => [...word][0]) : [...words[0] ?? ""].slice(0, 2);
  return letters.join("").toUpperCase() || "•";
}
function RepoMark({ name, logoId }) {
  const [failed, setFailed] = d(false);
  if (logoId === null || failed) return /* @__PURE__ */ u("span", { class: "repo-mono", "aria-hidden": "true", children: monogram(name) });
  return /* @__PURE__ */ u("img", { class: "repo-logo", src: `/api/projects/${encodeURIComponent(logoId)}/logo`, alt: "", decoding: "async", onError: () => setFailed(true) });
}
const logoIdOf = (project) => (project == null ? void 0 : project.hasLogo) ? project.id : null;
function projectStatus(project) {
  if (project.runningJobId) return { dot: "run", label: "A run is in progress" };
  if (!Number.isFinite(project.needsEyeCount)) return { dot: "", label: "Status not known yet" };
  const n = project.needsEyeCount;
  return n > 0 ? { dot: "warn", label: `${n} need${n === 1 ? "s" : ""} your eye` } : { dot: "ok", label: "Nothing needs your eye" };
}
function AddProject({ onAdd, onBrowse }) {
  const [open, setOpen] = d(false);
  const [path, setPath] = d("");
  const [busy, setBusy] = d(false);
  const [error, setError] = d(null);
  const attempt = async (work) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const submit = () => attempt(async () => {
    await onAdd(path.trim());
    setPath("");
    setOpen(false);
  });
  const browse = () => attempt(async () => {
    const chosen = await (onBrowse == null ? void 0 : onBrowse());
    if (chosen) setPath(chosen);
  });
  return /* @__PURE__ */ u("div", { class: "addproject", children: [
    /* @__PURE__ */ u("button", { type: "button", id: "addbtn", class: "btn quiet", "aria-expanded": open, onClick: () => setOpen(!open), children: "+ Add Project" }),
    open && /* @__PURE__ */ u(
      "form",
      {
        id: "addform",
        class: "addform",
        autocomplete: "off",
        onSubmit: (e) => {
          e.preventDefault();
          if (path.trim() && !busy) void submit();
        },
        children: [
          /* @__PURE__ */ u(
            "input",
            {
              id: "addpath",
              class: "field",
              type: "text",
              value: path,
              placeholder: "/path/to/project",
              "aria-label": "Project folder path",
              onInput: (e) => setPath(e.currentTarget.value)
            }
          ),
          /* @__PURE__ */ u("div", { class: "addactions", children: [
            onBrowse && /* @__PURE__ */ u("button", { type: "button", id: "browsebtn", class: "btn", disabled: busy, onClick: () => void browse(), children: "Browse…" }),
            /* @__PURE__ */ u("button", { type: "submit", class: "btn primary", disabled: busy || !path.trim(), children: "Add" })
          ] }),
          error && /* @__PURE__ */ u("p", { class: "note err", role: "alert", children: error })
        ]
      }
    )
  ] });
}
function OsStatus({ project }) {
  if (!project) return /* @__PURE__ */ u("p", { class: "muted", children: "Choose a project to see its status here." });
  const update = project.osUpdate;
  const known = (n) => Number.isFinite(n) ? n : "—";
  return /* @__PURE__ */ u("dl", { class: "facts", children: [
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Project 000" }),
      /* @__PURE__ */ u("dd", { children: project.osVersion ?? "Not recorded" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Update" }),
      /* @__PURE__ */ u("dd", { children: (update == null ? void 0 : update.updateAvailable) ? `v${update.cliVersion} is ready` : "None waiting" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Unsaved files" }),
      /* @__PURE__ */ u("dd", { class: "num", children: project.statusOk ? known(project.dirtyCount) : "Git status could not be read" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Needs your eye" }),
      /* @__PURE__ */ u("dd", { class: "num", children: known(project.needsEyeCount) })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Queued next" }),
      /* @__PURE__ */ u("dd", { class: "num", children: known(project.queuedCount) })
    ] }),
    /* @__PURE__ */ u("div", { class: "dev-only", children: [
      /* @__PURE__ */ u("dt", { children: "Branch" }),
      /* @__PURE__ */ u("dd", { class: "mono", children: project.branch ?? "Not known" })
    ] })
  ] });
}
function Shell(props) {
  var _a;
  const { projects, activeProjectId, tab, onSelectTab, onSelectProject, inspectorKey = null } = props;
  const [dark, setDark] = usePref("theme", "dark", "light");
  const [dev, setDev] = usePref("dev", "true", "false");
  const [railOpen, setRailOpen] = usePref("rail", "open", "closed");
  const [inspOpen, setInspOpen] = usePref("insp", "open", "closed");
  const [menuOpen, setMenuOpen] = d(false);
  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const projectName = (project == null ? void 0 : project.name) ?? "No project selected";
  const allowed = dev || !((_a = TABS.find((t) => t.id === tab)) == null ? void 0 : _a.devOnly);
  h(() => {
    if (allowed) save("p000-tab", tab);
    else onSelectTab("board");
  }, [tab, allowed]);
  h(() => {
    if (activeProjectId !== null) save("p000-project", activeProjectId);
  }, [activeProjectId]);
  h(() => {
    if (inspectorKey !== null) setInspOpen(true);
  }, [inspectorKey]);
  return /* @__PURE__ */ u("div", { class: "app", children: [
    /* @__PURE__ */ u("header", { class: "top", children: [
      /* @__PURE__ */ u("button", { type: "button", id: "menu", class: "icon-btn", "aria-label": "Toggle projects and navigation", "aria-expanded": menuOpen, "aria-controls": "rail", onClick: () => setMenuOpen(!menuOpen), children: /* @__PURE__ */ u(Icon, { name: "queue" }) }),
      /* @__PURE__ */ u("button", { type: "button", id: "toggle-rail", class: "icon-btn", "aria-label": "Left rail", "aria-pressed": railOpen, title: "Show or hide the left rail", onClick: () => setRailOpen(!railOpen), children: /* @__PURE__ */ u(Icon, { name: "panel-left" }) }),
      /* @__PURE__ */ u("div", { class: "title", children: [
        /* @__PURE__ */ u("span", { id: "plogo", class: "plogo", "aria-hidden": "true", children: /* @__PURE__ */ u(RepoMark, { name: projectName, logoId: logoIdOf(project) }, `${activeProjectId}|${logoIdOf(project)}`) }),
        /* @__PURE__ */ u("h1", { id: "ptitle", title: projectName, children: projectName })
      ] }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("button", { type: "button", id: "guidebtn", class: "icon-btn", "aria-label": "Open Mission Studio Guide", title: "Mission Studio Guide", onClick: () => onSelectTab("guide"), children: /* @__PURE__ */ u(Icon, { name: "help" }) }),
      /* @__PURE__ */ u("button", { type: "button", id: "devbtn", class: "pill", "aria-label": "Developer View", "aria-pressed": dev, title: "Show branches, models, and raw commands", onClick: () => setDev(!dev), children: [
        /* @__PURE__ */ u(Icon, { name: "eye", size: 16 }),
        /* @__PURE__ */ u("span", { class: "pill-text", children: "Developer View" })
      ] }),
      /* @__PURE__ */ u("button", { type: "button", id: "themebtn", class: "pill", "aria-label": "Dark theme", "aria-pressed": dark, title: "Switch Day / Dark", onClick: () => setDark(!dark), children: [
        /* @__PURE__ */ u(Icon, { name: dark ? "moon" : "sun", size: 16 }),
        /* @__PURE__ */ u("span", { class: "pill-text", children: dark ? "Dark" : "Day" })
      ] }),
      /* @__PURE__ */ u("button", { type: "button", id: "toggle-insp", class: "icon-btn", "aria-label": "Inspector", "aria-pressed": inspOpen, title: "Show or hide the inspector", onClick: () => setInspOpen(!inspOpen), children: /* @__PURE__ */ u(Icon, { name: "panel-right" }) })
    ] }),
    /* @__PURE__ */ u("div", { class: "body", children: [
      /* @__PURE__ */ u("nav", { id: "rail", class: menuOpen ? "rail open" : "rail", "aria-label": "Projects and navigation", children: [
        /* @__PURE__ */ u("div", { class: "brand", children: [
          /* @__PURE__ */ u(FlagshipIcon, {}),
          /* @__PURE__ */ u("span", { children: "Mission Studio" })
        ] }),
        /* @__PURE__ */ u("h2", { class: "rail-label", children: "Projects" }),
        /* @__PURE__ */ u("ul", { id: "plist", class: "plist", children: projects.map((p) => {
          const { dot, label } = projectStatus(p);
          const active = p.id === activeProjectId;
          return /* @__PURE__ */ u("li", { children: /* @__PURE__ */ u("button", { type: "button", class: active ? "pitem active" : "pitem", "aria-current": active ? "true" : void 0, title: p.path, onClick: () => onSelectProject(p.id), children: [
            /* @__PURE__ */ u(RepoMark, { name: p.name, logoId: logoIdOf(p) }, String(logoIdOf(p))),
            /* @__PURE__ */ u("span", { class: "name", children: p.name }),
            /* @__PURE__ */ u("span", { class: `dot ${dot}`, role: "img", "aria-label": label, title: label })
          ] }) }, p.id);
        }) }),
        projects.length === 0 && /* @__PURE__ */ u("p", { class: "meta rail-empty", children: "No projects yet. Add one below." }),
        /* @__PURE__ */ u(AddProject, { onAdd: props.onAddProject, onBrowse: props.onBrowseFolder }),
        TAB_GROUPS.map((group) => /* @__PURE__ */ u("div", { children: [
          /* @__PURE__ */ u("h2", { class: "rail-label", children: group.title }),
          /* @__PURE__ */ u("ul", { class: "tabs", children: group.tabs.map((t) => /* @__PURE__ */ u("li", { class: t.devOnly ? "dev-only" : void 0, children: /* @__PURE__ */ u("button", { type: "button", class: t.id === tab ? "tab active" : "tab", "data-tab": t.id, "aria-current": t.id === tab ? "page" : void 0, onClick: () => onSelectTab(t.id), children: [
            /* @__PURE__ */ u(Icon, { name: t.icon }),
            /* @__PURE__ */ u("span", { children: t.label })
          ] }) }, t.id)) })
        ] }, group.title)),
        props.onStartTour && /* @__PURE__ */ u("button", { type: "button", id: "tourbtn", class: "btn quiet", onClick: props.onStartTour, children: [
          /* @__PURE__ */ u(Icon, { name: "play", size: 16 }),
          "Take the tour"
        ] })
      ] }),
      /* @__PURE__ */ u("main", { id: "canvas", class: "canvas", children: allowed ? props.children : null }),
      /* @__PURE__ */ u("aside", { id: "insp", class: "insp", "aria-label": "Inspector", children: [
        /* @__PURE__ */ u("div", { class: "insp-head", children: [
          /* @__PURE__ */ u("h2", { children: props.inspector ? "Details" : "Quick status" }),
          /* @__PURE__ */ u("button", { type: "button", class: "icon-btn", "aria-label": "Close inspector", onClick: () => setInspOpen(false), children: /* @__PURE__ */ u(Icon, { name: "close" }) })
        ] }),
        props.inspector ?? /* @__PURE__ */ u(OsStatus, { project })
      ] })
    ] })
  ] });
}
const TOUR_KEY = "p000-tour-done";
const STEPS = [
  {
    icon: "board",
    title: "Your calm Mission Board",
    body: "Present shows what is waiting on you now, Future shows what is planned next, and Past shows what already shipped.",
    targets: ['.tab[data-tab="board"]']
  },
  {
    icon: "engine",
    title: "The 10-node Live Engine and PR playback",
    body: "Watch real work move through the 10 stations, or replay a finished pull request step by step. Anything that was not recorded says so.",
    targets: ['.tab[data-tab="engine"]']
  },
  {
    icon: "wraps",
    title: "Since You Were Away",
    body: "One wrap covers every project: what passed, what was fixed on a second try, and what needs you. Mark it as seen once activity has settled.",
    targets: ['[data-tour="wraps"]', '.tab[data-tab="board"]']
  },
  {
    icon: "ghost",
    title: "000 / GHOSTS and the Model Picker",
    body: "Ghosts are fixed bugs kept on file, so you can replay them on demand and see whether a test still reacts. The Model Picker saves which Builder each project uses.",
    targets: ['[data-tour="ghosts"]', '[data-tour="models"]', '.tab[data-tab="setup"]']
  },
  {
    icon: "kaizen",
    title: "Weekly Kaizen",
    body: "Pairings are ranked by the Wilson lower bound, a cautious score that small samples cannot inflate. The CUSUM advisory flags a slow drift early. It advises and never blocks.",
    targets: ['.tab[data-tab="kaizen"]']
  }
];
function markTourDone() {
  try {
    localStorage.setItem(TOUR_KEY, "true");
  } catch {
  }
}
const RING_GAP = 6;
const CARD_WIDTH = 360;
const EDGE = 16;
function findTarget(targets) {
  for (const selector of targets) {
    const el = document.querySelector(selector);
    if (!el) continue;
    el.scrollIntoView({ block: "nearest" });
    const r = el.getBoundingClientRect();
    const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    if (onScreen) return { top: r.top - RING_GAP, left: r.left - RING_GAP, width: r.width + 2 * RING_GAP, height: r.height + 2 * RING_GAP };
  }
  return null;
}
function cardPosition(box, cardHeight) {
  if (!box) return void 0;
  const left = box.left + box.width + EDGE;
  if (left + CARD_WIDTH + EDGE > innerWidth) return void 0;
  return { left: `${left}px`, top: `${Math.max(EDGE, Math.min(box.top, innerHeight - cardHeight - EDGE))}px` };
}
function SpotlightTour({ open, onClose }) {
  return open ? /* @__PURE__ */ u(TourDialog, { onClose }) : null;
}
function TourDialog({ onClose }) {
  const [index, setIndex] = d(0);
  const [box, setBox] = d(null);
  const [cardHeight, setCardHeight] = d(0);
  const dialog = A(null);
  const card = A(null);
  const heading = A(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;
  _(() => {
    var _a;
    (_a = dialog.current) == null ? void 0 : _a.showModal();
  }, []);
  _(() => {
    const place = () => {
      var _a;
      setBox(findTarget(step.targets));
      setCardHeight(((_a = card.current) == null ? void 0 : _a.offsetHeight) ?? 0);
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [step]);
  h(() => {
    var _a;
    return (_a = heading.current) == null ? void 0 : _a.focus();
  }, [index]);
  const finish = () => {
    var _a;
    return (_a = dialog.current) == null ? void 0 : _a.close();
  };
  const move = (by) => setIndex((i) => Math.max(0, Math.min(STEPS.length - 1, i + by)));
  return /* @__PURE__ */ u(
    "dialog",
    {
      ref: dialog,
      class: "tour",
      "aria-labelledby": "tour-title",
      "aria-describedby": "tour-body",
      onClose: () => {
        markTourDone();
        onClose();
      },
      onKeyDown: (e) => {
        if (e.key === "ArrowRight") move(1);
        else if (e.key === "ArrowLeft") move(-1);
      },
      children: [
        box ? /* @__PURE__ */ u("div", { class: "tour-ring", "aria-hidden": "true", style: { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` } }) : /* @__PURE__ */ u("div", { class: "tour-shade", "aria-hidden": "true" }),
        /* @__PURE__ */ u("div", { ref: card, class: `tour-card${cardPosition(box, cardHeight) ? "" : " centered"}`, style: cardPosition(box, cardHeight) ?? { top: "", left: "" }, children: [
          /* @__PURE__ */ u("div", { class: "tour-head", children: [
            /* @__PURE__ */ u(Icon, { name: step.icon, tile: "info", tileSize: 40 }),
            /* @__PURE__ */ u("span", { class: "meta num", children: [
              "Step ",
              index + 1,
              " of ",
              STEPS.length
            ] })
          ] }),
          /* @__PURE__ */ u("h2", { id: "tour-title", ref: heading, tabIndex: -1, children: step.title }),
          /* @__PURE__ */ u("p", { id: "tour-body", children: step.body }),
          /* @__PURE__ */ u("div", { class: "tour-actions", children: [
            !last && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", onClick: finish, children: "Skip tour" }),
            /* @__PURE__ */ u("span", { class: "spacer" }),
            index > 0 && /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: () => move(-1), children: "Back" }),
            /* @__PURE__ */ u("button", { type: "button", class: "btn primary", onClick: () => last ? finish() : move(1), children: last ? "Done" : "Next" })
          ] })
        ] })
      ]
    }
  );
}
function EmptyStudio() {
  const [tab, setTab] = d(readSavedTab);
  const [tourOpen, setTourOpen] = d(false);
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u(
      Shell,
      {
        projects: [],
        activeProjectId: null,
        tab,
        onSelectTab: setTab,
        onSelectProject: () => {
        },
        onAddProject: () => {
          throw new Error("Adding projects is not connected in this preview yet.");
        },
        onStartTour: () => setTourOpen(true),
        children: /* @__PURE__ */ u("div", { class: "empty", children: "Mission Studio v3.0 preview. No project data is connected yet." })
      }
    ),
    /* @__PURE__ */ u(SpotlightTour, { open: tourOpen, onClose: () => setTourOpen(false) })
  ] });
}
const root = document.getElementById("app");
if (root) R(/* @__PURE__ */ u(EmptyStudio, {}), root);
