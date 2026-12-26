// What kind of phone or browser this is.

import { readAgent } from "./agent.js";

export const { isIPhone, isIPad, isAndroid, isTooOld, kind } = readAgent(navigator.userAgent, navigator.maxTouchPoints);
export const isHomeScreen = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
export const canNotify = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
