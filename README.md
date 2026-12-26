# Partner App

A free app for two people who live apart. Each of you gets a doodle cat, and it lives on the phone of the
other one. The cat shows the last true thing you said: "Your Mochi is going home now."

| The home screen | A quote, a song, a picture | Make your cat |
| --- | --- | --- |
| ![The partner's cat walks on top of a note that says: Your Mochi is going home now.](docs/pictures/home.png) | ![The place where notes are kept, with a quote and a song on paper](docs/pictures/kept.png) | ![The cat maker with fur colors, patterns and things to wear](docs/pictures/cat.png) |

It is a web app. It goes on the Home Screen from the browser. There is no store, no account and no
advertising. Everybody can run their own copy, for free.

## What it does

- **Two people, one code.** One starts, sends a code, and the other one types it in. A pair is never more than two.
- **Say it with one tap.** "is going home now", "is back online", your own sentences, "No data soon", "Say hello".
- **Your phone says it by itself.** Arrived at work, left home, went to sleep, woke up, battery low, charging, started
  driving. You set up each one once, in Apple's Shortcuts app. The app walks you through it.
- **Thought of you.** A quote, a song or a picture, and a place where the two of you keep them.
- **The cats.** Everybody makes their own. It sleeps, walks, sits in a box or holds a phone without a signal, but only
  while the last notice says so.
- **Leaving.** One button deletes everything a person ever sent.

## The rules it keeps

1. **Nothing is a guess.** Every notice is something a person said, or something their phone knows for a fact.
2. **Each person shares by their own choice, from their own phone.** Nobody can turn it on for the other one.
3. **A pause is visible.** The partner sees that sharing is paused, never a made up reason.
4. **No map, no position, no trail.** The post office gets the name of a place, like "Work", and nothing else about it.
5. **One button deletes everything a person ever sent.**
6. **Silence is shown the way it is.** "Last heard 3 hours ago", and never "probably asleep".
7. **A dead line is shown.** When notifications stopped working on one phone, both people can see that.

And nobody is ever told whether something was opened.

## How it works

```
   your phone                       the post office                    their phone
   (a web page on                   (one function and                  (the same
   the Home Screen)                 its tables, Supabase)              web page)

   you tap a sentence  --------->   keeps it for 30 days
                                    locks a notification  --------->   Apple, Google or Mozilla
                                    for their phone only               bring it to the phone,
                                                                       which unlocks and shows it

   Apple's Shortcuts   --------->   checks the key of this
   "arrived at Work"                one automation, then
                                    does the same

                                    <---------------------------       opens the app, and asks:
                                    names, cats, notices,              what is new?
                                    links to pictures  --------->
```

- The page is plain files on GitHub Pages. It knows nothing about anybody.
- Each phone has a secret key of its own. The post office only keeps a scrambled form (a hash) of it, and of every
  invite code and every automation key.
- Notifications are standard Web Push. The post office encrypts each one for the one phone it goes to, so
  the push services of Apple, Google and Mozilla cannot read it. They see that one came, and when.
- Pictures are made smaller on the phone, and everything hidden in the file (the spot, the time, the kind of phone) is
  removed there. They lie in a closed bucket. The app gets a link to each one that works for an hour.

## What is not there

Please read this before you give it to somebody.

- **No end to end encryption.** Whoever runs a copy can read what is in its tables and see its pictures. The app says
  this to everybody who uses it: write it like a postcard.
- **One phone for each person.** A person is one key on one phone. A new phone means starting again with a new code.
  The key cannot be brought back either. If a phone is lost, only the person who runs the copy can delete its things.
- **English only.**
- **On an iPhone, the things a phone says by itself need a setup in the Shortcuts app.** Each one takes a few minutes. A web page
  cannot notice by itself that somebody arrived somewhere.
- **On Android, that part is untested.** Any automation app that can send a web request should work. Nobody has tried it.
- **An iPhone or iPad needs iOS 16.4 or newer,** and the app has to be opened from the Home Screen.
- **No promise that a notification arrives.** The app says "Sent to their phone" when the push service took it. More is not known.

## Run your own copy

It takes about half an hour, and it costs nothing. You need a computer with [Node.js](https://nodejs.org), a GitHub account and a
Supabase account. The names of the buttons are from December 2026.

**1. Get the files.** Fork this repository, or download it and make a public repository of your own. On the free plan of
GitHub, Pages needs a public one.

**2. Make the push keys,** once, in this folder:

```
node tools/make-push-keys.mjs ../my-private-push-key.txt
```

The private key goes into that file, which has to lie outside this folder. The public key is printed. Keep both. New keys would cut
off every phone that turned on notifications before.

**3. Make a Supabase project** at <https://supabase.com/dashboard>. Pick a region near the two people. Leave **Enable Data
API** switched on, because the post office uses it.

**4. Make the tables.** Click **SQL Editor** in the sidebar, paste everything from `supabase/schema.sql`, and click **Run**.
It also makes the private bucket `pictures`. You can run it again at any time, for example after an update. It deletes nothing.

If your project does not let the script make the bucket, make it by hand: **Storage**, **New bucket**, the name
`pictures`, **Public bucket** off, **Restrict file size** to 500 KB, **Restrict MIME types** to `image/jpeg`.

**5. Make the post office.** Click **Edge Functions**, **Deploy a new function**, **Via Editor**. Name it `notice`. Replace the whole
example with `supabase/functions/notice/index.ts`, and click **Deploy function**.

**6. Turn off the check of Supabase in front of it.** On the page of the function, open the settings, turn off **Verify JWT with
legacy secret**, and save. With it on, Supabase turns away every call that does not carry a key of the project, and the
page has none to carry. The post office checks its own keys: every call except starting, joining and the health check needs one.

**7. Add three secrets** on the page of the Edge Function secrets:

| Key | Value |
| --- | --- |
| `VAPID_PUBLIC_KEY` | the public key from step 2 |
| `VAPID_PRIVATE_KEY` | the one line in the private file from step 2 |
| `VAPID_SUBJECT` | the https address of your page, or `mailto:` and an address. The push services see it, and may use it if something goes wrong. |

**8. Is it open?** Open the address of the function in a browser. It looks like
`https://YOUR-PROJECT.supabase.co/functions/v1/notice`. It should say `"post_office":"open"`. If not, it names what is missing.

**9. Tell the app.** In `config.js`, put in the address of your function and your public key. Both are public. Nothing secret goes in there.
Do not skip this one. The address in there now is the one of whoever made this repository. With it, your page would use
their post office, and they could read what your people write.

**10. Put the page online.** In your repository: **Settings**, **Pages**, **Deploy from a branch**, `main`, `/ (root)`,
**Save**. A few minutes later the app is at `https://YOUR-NAME.github.io/YOUR-REPOSITORY/`.

**11. Try it.** Start on one phone, join on the other, turn on notifications on both, and say hello.

Good to know:

- **Another host than Supabase?** `index.html` tells the browser which addresses the page may talk to. Change
  `https://*.supabase.co` there, or the browser blocks every call. If your project has its own domain, the same is true.
- A free Supabase project is paused after a week in which almost nobody used it. The app is silent until you open the dashboard and
  click **Resume project**.
- The free plan has room for 1 GB of pictures and 500,000 calls a month. The post office stops taking pictures before the room is full.
- **You are now the person who could read everything.** The page "What this app knows about you" says so to the people who use your copy. If
  you make backups, or your plan makes them, deleted words stay in them until they run out. Leave the versioning of the
  bucket off. With it on, deleted pictures would stay.
- Before you upload a changed file from a computer: files whose names start with a dot, `.gitignore` and `.nojekyll`, are left
  out when you drag files into GitHub.

## Try it on your computer

Nothing to install except Node.js, and no build step. It was made and tested with version 26.

```
node tools/local-post-office.mjs
```

It prints two addresses. Open both, in two tabs of the same browser: the second one, with `?as=b` at the end,
is the second person. This only works on localhost. Everything is kept in memory and is gone when you stop it.

The tests need no connection either:

```
node --test
```

## The map

| Part | What it does |
| --- | --- |
| `index.html`, `style.css` | The page and its look. |
| `config.js` | The public settings: the address of the post office and the public push key. |
| `js/main.js` | Starts the app, keeps it up to date, shows the next screen. |
| `js/screens/` | One file for each screen. |
| `js/texts.js` | Every sentence of the app. |
| `js/route.js`, `js/store.js`, `js/place.js` | Which screen comes next, what the phone remembers, the address of the page and the invite link. |
| `js/api.js`, `js/notify.js` | Talking to the post office, and notifications. |
| `js/device.js`, `js/agent.js` | What kind of phone or browser this is, for the right steps on the first page. |
| `js/cat.js`, `js/pose.js`, `js/maker.js` | Draws the cats, decides what a cat does right now, and the cat maker without its screen. `tools/cat-preview.html` shows all of them. |
| `js/posts.js`, `js/notes.js`, `js/viewer.js` | The rules for a quote, a song and a picture, the paper notes, and a picture over the whole screen. |
| `js/picture.js`, `js/jpeg.js` | Makes a picture smaller, and takes out everything that is not the picture. |
| `js/guide.js` | What a phone can say by itself, and the steps for both looks of the Shortcuts app and for Android. |
| `js/tidy.js`, `js/time.js`, `js/ui.js`, `js/doodles.js` | Takes hidden characters out of names, says when something was, and the small tools and drawings every screen uses. |
| `sw.js` | The service worker. It shows notifications and keeps a copy of the app for when there is no connection. |
| `supabase/schema.sql` | The tables, and the closed bucket for the pictures. |
| `supabase/functions/notice/index.ts` | The post office. One file, no imports. Its first lines list every call. |
| `tools/` | Runs the app on your computer, makes the push keys and the icons. |
| `test/` | The tests. `attacks.test.mjs` tries to break in, `privacy.test.mjs` holds the page "What this app knows about you" against the code. |

A new name for the app goes in three places: `manifest.webmanifest`, the title in `index.html`, and
`APP_NAME` in `js/texts.js`.

What a phone sends by itself is one web request, and any app that can send one can do it:

```
POST <the address of the post office>
{"key":"key1_..."}
```

## Help out

`CONTRIBUTING.md` says how, and what a change must not break. Found a hole? `SECURITY.md` says where to tell.

MIT license, see `LICENSE`.
