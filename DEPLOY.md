# Deploy privado da equipe (Railway)

`server.py` (só biblioteca padrão do Python + SQLite) serve `HTML/latam-artists` e guarda as
decisões de revisão compartilhadas. Python, e não Next.js, porque o site já é estático e a API
são três rotas.

## Configuração no Railway

1. Serviço construído pelo `Dockerfile`; `railway.json` define o healthcheck `/healthz`.
2. **Volume** montado em `/data`. Sem ele, as decisões somem a cada deploy.
3. Variáveis:
   - `REVIEW_USERS_JSON`: objeto JSON `{"usuario": "senha"}`, uma senha longa e própria por pessoa.
     Definir só no painel do Railway, nunca no repositório.
   - `REVIEW_DB_PATH`: `/data/reviews.db` (já é o padrão da imagem).
   - `PORT`: fornecida pelo Railway.
4. Uma réplica só (SQLite em um volume).
5. Acessar somente por HTTPS: a senha vai no cabeçalho HTTP Basic.

Trocar ou remover uma senha exige novo deploy/restart. Decisões de quem saiu permanecem no banco.
O mesmo nome de usuário identifica o autor, então não reaproveitar nomes. Não há limite de
tentativas de senha, por isso as senhas precisam ser longas e aleatórias. Não há backup
automático: configurar backups do volume.

## API

Todas as rotas exigem HTTP Basic, exceto `GET /healthz` (responde só `ok`).

- `GET /api/decisions` → `{reviewer, decisions: [{artist_id, reviewer, decisao, nota, updated_at}]}`
- `PUT /api/decisions/:artist_id` com `{"decisao": "aceito|rejeitado|verificar", "nota": "..."}`
- `DELETE /api/decisions/:artist_id` apaga a decisão da própria pessoa

`PUT` e `DELETE` devolvem o mesmo formato do `GET` e exigem `Origin` igual ao host.
`artist_id` precisa existir em `data/revisao.json`; `nota` tem no máximo 4000 caracteres.

## Local

```bash
REVIEW_USERS_JSON="$(cat caminho/fora-do-repo/usuarios.json)" REVIEW_DB_PATH=/tmp/reviews.db python3 server.py
python3 -m unittest discover -s tests
```
