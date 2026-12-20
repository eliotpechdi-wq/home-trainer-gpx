# Home-trainer GPX

Appli web pour rouler n'importe quel parcours GPX sur un home-trainer connecté (protocole Bluetooth FTMS, par exemple Van Rysel D100) : la pente du tracé pilote la résistance.

- `home-trainer/` : l'appli (HTML + JS, aucune dépendance). Navigateur requis : Chrome (Android, Mac, PC) ou Bluefy sur iPhone.
- `deauville-2027-LD-velo-90km.gpx` : parcours vélo officiel Longue Distance du Triathlon de Deauville 2027 (route Strava de l'organisation).
- `deauville-2027-LD-run-21km.gpx` : parcours course à pied officiel (4 boucles sur les Planches).

Fonctions : import de GPX, pente réelle et pente envoyée (plafond réglable, difficulté en %), vitesse virtuelle calculée à partir de la puissance, ceinture cardio Bluetooth, départ à un km choisi, mode démo, export de la sortie en .tcx pour Garmin Connect ou Strava.
