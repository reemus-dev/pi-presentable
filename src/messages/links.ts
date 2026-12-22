import {pathToFileURL} from "node:url";
import {getMarkdownTheme} from "@earendil-works/pi-coding-agent";
import {
  getCapabilities,
  Markdown,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import {resolvePath} from "../pi/paths.js";

export type LinkTarget = (href: string) => string | undefined;

/** Pi 1.10 links every href. Newer Pi needs a resolver for relative paths. */
let resolvesLinks: boolean | undefined;
function defaultTarget(href: string) {
  if (/^(?:https?|mailto|file):/iu.test(href)) return href;
  if (resolvesLinks === undefined) {
    const theme = {
      ...getMarkdownTheme(),
      resolveLink(path: string) {
        resolvesLinks = true;
        return path;
      },
    };
    resolvesLinks = false;
    new Markdown("[label](path)", 0, 0, theme).render(40);
  }
  return resolvesLinks ? undefined : href;
}

type Link = {href?: string; text?: string};

/** Keep destinations and printed URLs with the rows that Pi rendered. */
export function blockLinks(theme: {
  resolveLink?: LinkTarget;
  linkUrl: (text: string) => string;
}) {
  const targets = new Map<string, string | undefined>();
  const printed = new Set<string>();
  const resolver = theme.resolveLink?.bind(theme) ?? defaultTarget;

  function resolveLink(href: string) {
    if (!targets.has(href)) targets.set(href, resolver(href));
    return targets.get(href);
  }

  function linkUrl(text: string) {
    const styled = theme.linkUrl(text);
    if (stripTerminalSequences(styled) === text) printed.add(text);
    return styled;
  }

  function suffix({href, text}: Link) {
    if (!href || href === text || href === `mailto:${text}`) return "";
    const value = ` (${href})`;
    return printed.has(value) ? value : "";
  }

  function safe(link: Link, cwd?: string) {
    const {href, text} = link;
    if (!href || href === text || href === `mailto:${text}`) return true;
    const target = resolveLink(href);
    if (target === undefined || !getCapabilities().hyperlinks) {
      return !!suffix(link);
    }
    return copyableLink(href, target, cwd);
  }

  /** Keep block syntax on drag, but only the printed labels and URL suffixes. */
  function labelled(
    markdown: string,
    labels: (Link & {type: string; raw: string})[],
  ) {
    let result = "";
    let offset = 0;
    for (const label of labels) {
      const {raw, text} = label;
      if (!text || raw.includes("\n") || raw === markdown) return;
      // A linked image's outer label is Markdown, not the printed alt text.
      if (label.type === "link" && text.includes("![")) return;
      // A literal occurrence in e.g. code makes the position ambiguous.
      const start = markdown.indexOf(raw, offset);
      if (start < 0 || markdown.lastIndexOf(raw) !== start) return;
      result += markdown.slice(offset, start) + text;
      if (label.type === "link") result += suffix(label);
      offset = start + raw.length;
    }
    return result + markdown.slice(offset);
  }

  function urls(links: Link[], linked: string[] | undefined) {
    const seen = new Set<string>();
    for (const {href, text} of links) {
      if (
        !href ||
        !text ||
        seen.has(href) ||
        /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(href)
      ) {
        continue;
      }
      const target = resolveLink(href);
      if (
        target === undefined ||
        !linked?.some((row) => row.includes(`\u001B]8;;${target}\u001B\\`))
      ) {
        continue;
      }
      seen.add(href);
    }
    return seen;
  }

  return {resolveLink, linkUrl, labelled, safe, urls};
}

/**
 * A resolver can hide a destination. Only accept a rewrite to Pi's file URL for
 * that exact path. Check the spelling, not today's filesystem contents.
 */
export function copyableLink(href: string, target: string, cwd?: string) {
  if (target === href) return true;
  if (
    !cwd ||
    !target.startsWith("file:") ||
    /^(?:https?|mailto|file):/iu.test(href)
  ) {
    return false;
  }
  const path = href.replace(/(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/u, "");
  const absolute = resolvePath(path, cwd);
  return absolute !== undefined && pathToFileURL(absolute).href === target;
}
