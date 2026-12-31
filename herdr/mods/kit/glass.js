import { shared } from "herdr";

export const GLASS_LAYOUT = "kit-stillglass";
export const glassOn = () => shared("layout") === GLASS_LAYOUT;
