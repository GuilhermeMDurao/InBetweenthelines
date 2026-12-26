# Deploy privado da equipe (Railway)

`server.py` (só biblioteca padrão do Python + SQLite) serve `HTML/latam-artists` e guarda as
decisões de revisão compartilhadas. Python, e não Next.js, porque o site já é estático e a API
são três rotas.

## Configuração no Railway

1. Serviço construído pelo `Dockerfile`; `railway.json` define o healthcheck `/healthz`.
2. **Volume** montado em `/data`. Sem ele, as decisões somem a cada deploy.
3. Variáveis:
   - `REVIEW_PASSWORD`: uma senha única e longa da equipe. Definir só no Railway, nunca no
     repositório. A tela de login pede só a senha.
   - `REVIEW_DB_PATH`: `/data/reviews.db` (já é o padrão da imagem).
   - `PORT`: fornecida pelo Railway.
4. Uma réplica só (SQLite em um volume).
5. Acessar somente por HTTPS: a senha vai no corpo do formulário de login.

Trocar a senha exige novo deploy/restart e derruba as sessões abertas. Ninguém se identifica: cada
navegador recebe um rótulo anônimo (`anon-xxxxxx`) num cookie, para que um comentário não apague o
de outra pessoa. Quem limpa os cookies ganha outro rótulo e não edita mais o comentário antigo. Uma
senha errada custa 1 s, sem bloqueio, por isso ela precisa ser longa. Não há backup automático:
configurar backups do volume.

## API

Todas as rotas exigem o cookie de sessão (`POST /login` com o campo `password`), exceto `/login` e
`GET /healthz` (responde só `ok`).

- `GET /api/decisions` → `{reviewer, decisions: [{artist_id, reviewer, decisao, nota, updated_at}]}`
- `PUT /api/decisions/:artist_id` com `{"decisao": "aceito|rejeitado|verificar|\"\"", "nota": "..."}` (decisão vazia = só comentário)
- `DELETE /api/decisions/:artist_id` apaga a decisão e o comentário da própria pessoa

`PUT` e `DELETE` devolvem o mesmo formato do `GET` e exigem `Origin` igual ao host.
`artist_id` precisa existir em `data/revisao.json`; `nota` tem no máximo 4000 caracteres.

## Local

```bash
REVIEW_PASSWORD="senha-local" REVIEW_DB_PATH=/tmp/reviews.db python3 server.py
python3 -m unittest discover -s tests
```
