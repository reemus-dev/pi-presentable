import type {Theme} from "@earendil-works/pi-coding-agent";

export function keyHint(theme: Theme) {
  return (key: string, action: string) =>
    theme.fg("muted", key) + " " + theme.fg("dim", action);
}
