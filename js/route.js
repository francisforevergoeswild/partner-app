// Which screen comes next. One place decides, from what is known, so nobody can get stuck.

export function whichScreen({ state, device, lost = false, ready = true }) {
  if (!ready) return "notSetUp";
  if (device.isTooOld) return "install";
  // Somebody started to delete everything. Until that is finished there is no other screen.
  if (state.leaving) return "leaving";
  if (lost) return "gone";
  if (!state.token) {
    // A Home Screen app starts with an empty memory. So on an iPhone nothing begins in the tab.
    if (!device.isHomeScreen && (device.isIPhone || !state.inTab)) return "install";
    return "start";
  }
  if (!state.paired) return state.home?.left && !state.invitedAgain ? "left" : "waiting";
  if (!state.nicknameAsked) return "nickname";
  // Once, and not to somebody who made a cat already.
  if (!state.catAsked && !state.home?.me?.cat) return "catOffer";
  if (!state.notify) return "notifications";
  return "home";
}
