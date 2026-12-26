# Home-trainer GPX

Appli web pour rouler n'importe quel parcours GPX sur un home-trainer connecté (protocole Bluetooth FTMS, par exemple Van Rysel D100) : la pente du tracé pilote la résistance.

- `home-trainer/` : l'appli (HTML + JS, sans installation). Navigateur requis : Chrome ou Edge (Android, Mac, PC) ou Bluefy sur iPhone.
- `deauville-2027-LD-velo-90km.gpx` : parcours vélo officiel Longue Distance du Triathlon de Deauville 2027 (route Strava de l'organisation).
- `deauville-2027-LD-run-21km.gpx` : parcours course à pied officiel (4 boucles sur les Planches).

Fonctions : import de GPX, pente réelle et pente ressentie (zone réglable, difficulté en %), vitesse virtuelle calculée à partir de la puissance, ceinture cardio Bluetooth, départ à un km choisi, mode démo, bilan de fin de sortie, envoi direct sur Strava (sortie virtuelle, avec une application API personnelle ; les identifiants restent dans le navigateur) ou fichier .tcx. Une montre Garmin qui diffuse la fréquence cardiaque en Bluetooth sert de cardio.

Vitesses virtuelles : rapports du vélo d'après sa fiche technique (plateaux, cassette), boutons à l'écran ou flèches haut et bas, et pente ressentie toujours dans la zone de résistance du home-trainer : les pentes du parcours et les vitesses y sont réparties selon le logarithme du couple. La vitesse d'avancée est calculée à part, avec les watts, la pente réelle, les poids, la position et les pneus.

Vue 3D (`home-trainer/scene.js` pour l'affichage, `tiles.js` pour le calcul du décor dans un fil séparé, `cyclist.js`, avec three.js, licence MIT, copié dans `vendor/`) générée autour du GPX choisi, en France : photos aériennes BD ORTHO, relief RGE ALTI, bâtiments, végétation et eau BD TOPO, chargés en direct depuis la Géoplateforme de l'IGN. Cycliste personnalisable (peau, tenue, casque, vélo) et compagnons de route.

Des panneaux d'encouragement apparaissent en haut de certaines côtes, sur n'importe quel GPX. Leurs textes sont dans `MOTS` (`scene.js`).

Manettes Zwift Click (`home-trainer/clicks.js`) : changement de pignon et de plateau, avec le protocole non officiel décrit par la communauté. La manette gauche du Click v2 peut demander un passage par Zwift.
