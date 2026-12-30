# Hagekrig

Skytespill i nettleseren: én mot én, førstemann til 10. Kan også øves alene mot roboter. Krever tastatur og mus.

Legg filene i et offentlig kodelager og slå på GitHub Pages (Settings, Pages, Deploy from a branch, main, / root).

Spillerne kobles direkte sammen med WebRTC. PeerJS sin åpne tjeneste brukes bare til å finne hverandre, og eventuelt som relé. Den som lager duellen er vert og må ha siden åpen.

| Fil | Innhold |
|---|---|
| game.js | Grafikk, bevegelse, våpen, øvingsroboter |
| duel.js | Lobby og kobling mellom spill, nettverk og regler |
| net.js | Nettverk |
| match.js, arena.js | Kampregler, startpunkter og gjenstander |
| avatar.js | Motspillerfiguren |
| model.json, model.bin.gz, tex | Kartet |

Tredjepart (alle MIT): three.js, three-mesh-bvh, PeerJS og hendene fra @webxr-input-profiles/assets.
