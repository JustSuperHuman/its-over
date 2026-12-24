# It's Over

A slideshow about what one year of AI looked like. Your phone is the remote.

**[justsuperhuman.com/2027](https://justsuperhuman.com/2027)**

![It's Over](deck/preview.png)

[![Brought to you by JustGains](brand/justgains-banner.svg)](https://justgains.com)

## Run it

```
npm install
npm start
```

Open http://localhost:2027/2027 and scan the code with your phone, or start without one. The arrow keys work too. To pair a phone with your own copy, open it by your computer's network address, such as `http://192.168.1.20:2027/2027`.

The slides are in [`deck/index.html`](deck/index.html), in the list called `DECK`. Add `?slide=12` to a link to open that slide.

`npm run update` puts your changes online. It uses the Fly.io app in `fly.toml` and the storage bucket in `update.js`, so point those at your own first.

## License

The code is [MIT](LICENSE). The Inter font has [its own license](deck/fonts/OFL.txt). The clips, photos and posts belong to the people credited on each slide, so they are not in this repo. The JustGains name and logo belong to JustGains.

Brought to you by [justgains.com](https://justgains.com)
