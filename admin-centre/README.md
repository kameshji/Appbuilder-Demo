# Admin Centre

A PA Studio solution that runs the licence server (cloud.pothipath.com) from your own PA Studio: a dashboard, and an app with buttons for every owner command. Import it into your Hero or Super Hero copy. It also fits Free: 11 tables (of 25) and 3 flows (of 10).

What it brings: the connection "Licence server" with one action per owner command, 11 tables (Summary, Daily stats, Plans, Places, Licences, Reservations, Orders, Messages, Audit log, Licence files, Installs), 3 flows ("Refresh admin data now", "Refresh admin data" every 30 minutes, "Licence server command" for the buttons), the dashboard "Licence server" and the app "Admin Centre". The token is never in the package.

## Set it up

1. Make an owner token on your computer. The token is written to the file only:

   ```
   node scripts/licence/admin.mjs token-new --out <file> --label "PA Studio"
   ```

2. In PA Studio go to the address `#connections` (it is not in the Personal menu, but it opens by address). Add an HTTP connection named exactly **Licence server**:
   - Base URL `https://cloud.pothipath.com`
   - Allowed hosts `cloud.pothipath.com`
   - Authentication: API key, in a header, header name `X-Ab-Owner-Token`
   - API key: paste the token from the file.

   Make the connection before you import. The import then uses it for the flows, and adds the actions to it. If you import first, the import stops with "Choose the connection that replaces Licence server".
3. Delete the token file.
4. Go to the address `#solutions`, choose Import, and pick `admin-centre.solution.yaml`. Use the normal import, not "import as a copy", because a copy leaves out the dashboard.
5. Open Automations and switch on the three flows. Switch on "Refresh admin data now" and "Licence server command" first, then "Refresh admin data" (the 30-minute schedule).
6. Open the app **Admin Centre** and press **Refresh now**. The dashboard is under Dashboards: **Licence server**.

## Using it

- **Overview**: the key numbers, when they were last refreshed, and charts. **Refresh now** reads everything again. The schedule also does this every 30 minutes.
- **Licences**: select a licence. You can then use Change plan, Extend updates (pick a date, or tick "Updates for life"), Suspend, Cancel licence (both take days of notice and an optional message), Resume, New licence file, Revoke keys, Show installs, Release install and Delete licence. Suspend, Cancel, Revoke and Delete ask you to confirm first.
- **Create licence**: pick a plan, add a note, and press Create. The licence file appears in the list. Each file holds an install key, so send it only to the licence holder. It is also kept in the table "Licence files": delete rows you no longer need.
- **Places**: the founding places, and the reservations. Select one and press **Free this place**.
- **Orders**: select one and press **Delete order**. This removes only the order record (for example a test payment). Its licence and place stay.
- **Messages** and **Audit log**: read only.

The line at the bottom of each screen shows the answer from the licence server, or its error message.

## Revoke the token

```
node scripts/licence/admin.mjs token-list
node scripts/licence/admin.mjs token-revoke <token id>
```

After revoking, the flows fail with HTTP 401 until you make a new token and paste it into the connection "Licence server".

## For developers

The package is built from `server/core/actions/admin-centre.build.ts`. `server/core/actions/admin-centre.integration.test.ts` imports it into a test server, runs it against the PHP licence server and checks it (`APPBUILDER_TEST_DB=... npx vitest run server/core/actions/admin-centre.integration.test.ts`). It needs php, and it is skipped without php. With `ADMIN_CENTRE_WRITE=1` it first rebuilds and rewrites the package.
