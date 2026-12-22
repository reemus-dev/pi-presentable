// Dense tool headings use the same glyphs in both styles.
export const TOOL_ICONS = Object.freeze({
  lines: "≡",
  search: "◎",
  diff: "±",
  write: "↧",
  shell: ">",
  tool: "◇",
  code: "λ",
});

// Keep spacing in the renderer. A missing Nerd Font variant inherits Unicode.
const unicode = {
  copy: "⧉",
  open: "↗",
  command: ">_",
  script: "<>",
  zoomIn: "⊕",
  zoomOut: "⊖",
  latest: "↓",

  user: "❯",
  progress: "○",
  pending: "○",
  reply: "●",
  track: {user: "❯", reply: "●", shared: "◇", idle: "•"},
  // H1 has an underline instead of a marker and hanging label.
  headingMarkers: ["◆", "◈", "⟐", "◇", "◇"],
  headingLabels: ["H2", "H3", "H4", "H5", "H6"],
  collapsed: "▸",
  expanded: "▾",
  focus: "▎",
  guide: "│",
  nestedGuide: "┊",

  ...TOOL_ICONS,
  success: "✓",
  failed: "×",
  active: "◌",
};

export const ICONS = {
  unicode,
  nerd: {
    ...unicode,
    // Codicons: quote, person, robot, layers, dot.
    progress: "",
    pending: "",
    track: {user: "", reply: "", shared: "", idle: ""},
    collapsed: "",
    expanded: "",
    // Material format_header labels.
    headingLabels: ["󰉬", "󰉭", "󰉮", "󰉯", "󰉰"],
    // Codicons: copy, link_external, terminal, code, zoom_in, zoom_out.
    copy: "",
    open: "",
    command: "",
    script: "",
    zoomIn: "",
    zoomOut: "",
    // Font Awesome: angle_double_down.
    latest: "",
  },
};

export type IconStyle = keyof typeof ICONS;
export type Icons = typeof unicode;
