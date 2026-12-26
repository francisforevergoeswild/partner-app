// What this phone remembers. Everything sits under one name in the browser's own memory.

const FRESH = {
  token: "", // the secret key of this person
  name: "",
  nickname: "",
  nicknameAsked: false,
  paired: false,
  notify: "", // "on", or "no" when the person said no, or empty while nobody asked yet
  catAsked: false, // the cat maker was offered, once
  partnerLook: "", // how my partner's cat looked when it was last on this screen
  inTab: false, // the person wants to use the app in a browser tab
  invite: "", // my own code, to send
  inviteUntil: "",
  invitedAgain: false, // a new code was made after my partner left
  leftName: "", // what I called the partner who left, because the post office does not know it any more
  leaveAsked: false, // I asked to delete everything. When the post office does not know me then, it worked
  leaving: false, // it started, and not everything is gone yet
  gotCode: "", // the code from an invite link
  paper: "auto", // "light", "dark", or "auto" for the setting of the phone
  accent: "butter",
  sentences: [], // my own ones
  autoLater: false, // no more hints on the home screen about what the phone can say by itself
  drafts: { quote: {}, song: {}, picture: {} }, // what is written in the forms and not sent yet
  opened: [], // notes I opened, until the post office knows it too
  kept: [], // the first page of what we kept, for when there is no connection
  layout: "", // which look of the Shortcuts app this phone has: "new", "old", or "android"
  home: null, // the last answer for the home screen, for when there is no connection
  clockOffset: 0, // how far this phone's clock is off, in milliseconds
};

export function createStore(storage, second = false) {
  const name = second ? "partner-app-b" : "partner-app";
  let state = { ...FRESH };
  try {
    state = { ...FRESH, ...JSON.parse(storage.getItem(name)) };
  } catch {
    // Nothing kept yet, or not readable. Start fresh.
  }
  function keep() {
    try {
      storage.setItem(name, JSON.stringify(state));
    } catch {
      // A private window may refuse. The app works until it is closed.
    }
  }
  return {
    get state() {
      return state;
    },
    // Not one word stays on this phone.
    forgetAll() {
      state = { ...FRESH };
      try {
        storage.removeItem(name);
      } catch {
        // Nothing was kept in here then.
      }
    },
    remember(changes) {
      state = { ...state, ...changes };
      keep();
    },
    // Forgets the person and the pair. How the app looks and the own sentences stay.
    startAgain() {
      const { paper, accent, sentences, inTab, layout, name: mine } = state;
      state = { ...FRESH, paper, accent, sentences, inTab, layout, name: mine };
      keep();
    },
  };
}
