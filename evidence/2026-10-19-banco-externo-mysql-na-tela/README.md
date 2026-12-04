# MySQL external database via screen — actual installation (10/19/2026)

**Type:** HISTORY (manual screen capture, cropped only in the functionality area).

**Against which code:** image built from the head of #2639, `208e55ad4` (brings #2638 and #2640 below), running on a VPS with the `baseline.sql` of this commit applied. Database on the other side: MySQL 8.4 disposable, with dummy data (`loja_teste`: 3 products, 2 orders).

| Archive | What proves |
|---|---|
| `grade-le-o-mysql.png` | After saving the MySQL connection and releasing only `produtos`, the grid reads the MySQL lines (correct accent on "Cap"). |
| `aviso-de-usuario-que-escreve.png` | "Test" with a user who has INSERT/UPDATE: "Connected" and "MySQL" badges and the warning that the user can write. |

**Not measured by screen:** the agent querying MySQL in a conversation. This is covered by #2640's test against real MySQL 8.
