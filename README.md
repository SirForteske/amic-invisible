# Amic Invisible

Aplicació web per fer el sorteig de l'amic invisible i enviar el resultat per correu als participants.

## Funcionament

- Qualsevol participant pot entrar amb el seu usuari i contrasenya i veure a qui ha de fer el regal.
- L'usuari administrador (`agimenez`, configurable amb `ADMIN_USERNAME`) veu un panell des d'on pot:
  - editar i desar els correus dels participants,
  - enviar els correus pendents,
  - reenviar a tots o a un participant concret,
  - regenerar els aparellaments (amb confirmació).

## Configuració

1. Copia `.env.example` a `.env` i omple els valors.
2. Crea un compte gratuït a [Brevo](https://www.brevo.com/), verifica el correu remitent i genera una API key (`BREVO_API_KEY`).
3. Crea una base de dades gratuïta a [Turso](https://turso.tech/) i omple `TURSO_DATABASE_URL` i `TURSO_AUTH_TOKEN`.
4. Migra les dades existents (usuaris, event i **aparellaments actuals**) cap a Turso:

   ```bash
   npm run db:init
   ```

   El sorteig existent es conserva: no es regenera res.

## Execució local

```bash
npm install
npm start
```

Si no defineixes `TURSO_DATABASE_URL`, l'aplicació fa servir el fitxer indicat a `DB_FILE` (per defecte `2026.db`).

## Desplegament a Render

- Afegeix totes les variables de `.env.example` a Render.
- Render gratuït bloqueja els ports SMTP; per això els correus s'envien amb l'API HTTPS de Brevo.
- La base de dades SQLite local de Render és efímera; per això les dades persistent (aparellaments, correus i registre d'enviaments) viuen a Turso.

## Notes

- Les contrasenyes dels usuaris s'emmagatzemen amb bcrypt.
- El registre d'enviaments permet reintentar els correus fallits sense duplicar els ja enviats.
