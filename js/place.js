// Everything that is read from the address of the page. No part of this touches the page itself.

// Only on localhost, "?as=b" makes a tab the second person, with a memory of its own.
export function isSecondPerson({ hostname, search }) {
  return hostname === "localhost" && new URLSearchParams(search).get("as") === "b";
}

const CODE = /[A-HJKMNP-Z2-9]{8}/;
const IN_WORDS = /\b[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}\b/;

// Reads a code however it was typed or pasted: with the link, inside the whole message, or bare.
// Gives back "ABCD-EFGH", or null.
export function readCode(text) {
  const given = String(text ?? "");
  const inLink = /[#&]join=([^&\s]+)/i.exec(given)?.[1];
  // In big letters first, because small ones could also be a word like "half-made".
  const inMessage = (IN_WORDS.exec(given) ?? new RegExp(IN_WORDS, "i").exec(given))?.[0];
  const bare = (inLink ?? inMessage ?? given).toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  return bare.length === 8 && CODE.test(bare) ? `${bare.slice(0, 4)}-${bare.slice(4)}` : null;
}

// The code goes behind the "#", which a browser never sends to anybody.
export function inviteLink({ origin, pathname }, code) {
  return `${origin}${pathname}#join=${code}`;
}

// On GitHub Pages the address of the page says where its code is. Anywhere else nobody can know.
export function codeAddress({ hostname, pathname }) {
  const owner = /^([a-z0-9-]+)\.github\.io$/i.exec(hostname)?.[1];
  const repository = pathname.split("/")[1];
  return owner && repository ? `https://github.com/${owner}/${repository}` : null;
}
