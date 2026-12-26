// What the name a browser gives itself says about the phone in somebody's hand. Needs no browser.

// Browsers and other apps that show pages on an iPhone and are not Safari.
const NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|OPX\/|GSA\/|DuckDuckGo|YaBrowser|Focus\//;
// A page that was opened inside another app, like from a message.
const INSIDE = /FBAN|FBAV|FB_IAB|Instagram|Snapchat|TikTok|musical_ly|Line\/|LinkedInApp|Pinterest|MicroMessenger|; wv\)/;
const NOT_CHROME = /SamsungBrowser|Firefox|EdgA|OPR\/|DuckDuckGo|YaBrowser|UCBrowser/;

export function readAgent(agent, touchPoints = 0) {
  // An iPad says it is a Mac. No Mac has a screen to touch.
  const isIPad = /iPad/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1);
  const isIPhone = isIPad || /iPhone|iPod/.test(agent);
  const isAndroid = /Android/.test(agent);
  const version = /(?:iPhone )?OS (\d+)_(\d+)/.exec(agent);
  const isTooOld = isIPhone && version !== null && Number(version[1]) * 100 + Number(version[2]) < 1604;
  const isSafari = isIPhone && /Version\/.*Safari\//.test(agent) && !NOT_SAFARI.test(agent) && !INSIDE.test(agent);
  const isChrome = isAndroid && /Chrome\//.test(agent) && !NOT_CHROME.test(agent) && !INSIDE.test(agent);
  // The one whose steps the first page shows.
  const kind = isIPhone ? (isSafari ? (isIPad ? "ipad" : "iphone") : "notSafari")
    : isAndroid ? (isChrome ? "android" : "notChrome") : "computer";
  return { isIPhone, isIPad, isAndroid, isTooOld, kind };
}
