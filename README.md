# Partner App

An app for two people who live apart. This repository holds the first piece: a bare test page
that checks two things on real phones.

1. A web app on the Home Screen of an iPhone gets a push notification while the app is closed and the phone is locked.
2. The iPhone's own Shortcuts app can send a notice by itself, for example on arriving somewhere, and the other phone gets it.

There is no design here yet and no real pairing. Two phones that type the same room code are a pair.
Please do not use it for anything private: whoever knows the room code can join the room.

## The parts

| Part | What it does |
| --- | --- |
| `index.html`, `app.js`, `style.css` | The page. It walks through six steps. |
| `sw.js` | The service worker. It shows the notification when a push arrives. |
| `config.js` | The public settings: the address of the post office and the public push key. |
| `supabase/schema.sql` | The two tables. |
| `supabase/functions/notice/index.ts` | The post office. It takes a notice in and sends it to the other phones in the room. |
| `tools/` | Small Node scripts. |
| `test/` | The tests. |

There is nothing to install and no build step. The tools and tests need Node.js. They were made and tested with version 26.

## Try it on a computer

```
node tools/local-post-office.mjs
```

Then open http://localhost:8787/partner-app/ . Everything is kept in memory and is gone when you stop it.
To play both phones, open the page in two different browsers or two Chrome profiles. Two tabs of one
browser count as one phone.

## Run the tests

```
node --test
```

## Set up your own

1. Make the push keys: `node tools/make-push-keys.mjs <a file outside this folder>`
2. Run `supabase/schema.sql` in the SQL Editor of a Supabase project.
3. Create an Edge Function named `notice` and paste `supabase/functions/notice/index.ts` into it.
4. Turn off "Verify JWT" for that function. The post office checks its own tokens.
5. Add the secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (an https address or a mailto address).
6. Open the address of the function in a browser. It says "open" or names what is missing.
7. Put the address and the public key into `config.js`, and serve this folder with GitHub Pages.

## Sending a notice from Shortcuts

One POST to the address of the function, with a JSON body:

```json
{ "token": "the secret token of this phone", "kind": "arrive", "place": "Work" }
```

`kind` is one of `hello`, `arrive`, `leave`, `charging`, `unplugged`. `place` is optional.
The token never goes into the address. The post office refuses it there.

## What is kept

The room code, the name typed for each phone, a hash of its token, its push subscription, and the
notices (kind, place name, time). No location is ever sent, only the name of the place that was typed.

No license has been chosen yet.
