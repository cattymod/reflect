# CattyMod Reflect

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/cattymod/reflect)

CattyMod Reflect is a [TurboWarp Trampoline](https://trampoline.turbowarp.org) clone built to run on Cloudflare Workers. It is used by CattyMod to provide several Scratch-related services through a single endpoint.

Unlike a traditional Trampoline deployment, Reflect runs entirely on Cloudflare Workers, making use of its built-in caching and request handling capabilities.

## Live Preview

A public instance is available at [reflect.cattymod.app](https://reflect.cattymod.app).

The root URL redirects to the [CattyMod Reflect Docs](https://cattymod.app/docs/reflect).

## Features

Reflect provides a number of endpoints for working with Scratch services, including:

- **Scratch API:** Fetch project, user, and studio project information directly from the Scratch API.
- **Project Thumbnails:** Retrieve project thumbnails with support for resizing and WebP conversion.
- **User Avatars:** Retrieve user avatars using either a Scratch username or user ID.
- **Translation:** Access Scratch's translation service.
- **Text-to-Speech:** Generate speech audio using Scratch's text-to-speech service.
- **Caching:** Responses are cached using Cloudflare's Cache API to reduce unnecessary requests to upstream services.
- **Rate Limiting:** Certain endpoints have request limits to help prevent excessive usage.

## How to use Reflect

If you're migrating from TurboWarp, simply open [CattyMod](https://studio.cattymod.app) and it's enabled by default! 

If you're migrating from using Trampoline in your code, simply replace `trampoline.turbowarp.org` with `reflect.cattymod.app`.

If you're using it in your new code, follow the Docs below, and use `reflect.cattymod.app`.

## Documentation

You can find the documentation on [CattyMod Docs](https://docs.cattymod.app/reflect).

## Source Code

The backend is contained in [`worker.js`](worker.js).

It handles incoming requests, validates parameters, communicates with Scratch's services, and manages caching and rate limiting.

## License

CattyMod Reflect is licensed under the **Apache License 2.0**.

See the [`LICENSE`](LICENSE) file for the full license text.
