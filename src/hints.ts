import type {Theme} from "@earendil-works/pi-coding-agent";

export function keyHint(theme: Theme) {
  return (key: string, action: string) =>
    theme.fg("accent", key) + " " + theme.fg("muted", action);
}
