# API HTTP

Todas as rotas são internas do app (sem autenticação) e respondem JSON, exceto `/go`.

## Tipo `Track`

```ts
{
  title: string;
  artist: string;
  album?: string;
  cover?: string;      // URL https
  isrc?: string;       // 12 caracteres
  duration?: number;   // segundos
  links: {             // ao menos um
    spotify?: string; ytmusic?: string; youtube?: string;
    deezer?: string;  amazon?: string;
  };
}
```

---

## `POST /api/resolve`

Transforma texto colado em faixas. Uma entrada por linha: links ou `artista - música`.

**Body**

```json
{ "input": "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT\nTim Maia - Azul da cor do mar" }
```

**200**

```json
{
  "tracks": [Track, ...],
  "errors": [{ "input": "https://open.spotify.com/playlist/…", "message": "playlist do Spotify ainda não rola…" }]
}
```

Erros por linha não derrubam a requisição. **400** quando `input` está vazio.

---

## `GET /api/search?q=…`

Busca faixas no Deezer (até 12). `q` com menos de 2 caracteres devolve lista vazia.

**200** `{ "tracks": [Track, ...] }` · **502** quando o Deezer falha.

---

## `POST /api/mixes`

Salva um FWD.

**Body**

```json
{
  "secret": "v1.<iv>.<ciphertext>",
  "tracks": [Track, ...]
}
```

- `secret`: assunto, remetente e mensagem **já criptografados no navegador** (`encryptSecret` em `lib/crypto.ts`, AES-256-GCM). O servidor nunca recebe esses campos em texto: `title`/`author`/`note` em texto puro são ignorados, e sem um `secret` válido a resposta é **400**.
  O envelope também leva a nota (0–5 fitas, de meia em meia) e a observação de cada faixa, indexadas pela posição.
- `tracks`: de 1 a 500. Se uma faixa vier sem título ou sem link confiável, o FWD inteiro é recusado (**400** com a posição), pra não desalinhar as notas cifradas. Ficam em texto puro, porque o servidor precisa delas para buscar os links.

**201** `{ "id": "yAmoCoy", "editToken": "<43 chars>" }` · **400** formato inválido, `secret` ausente ou faixa inválida.

O link de compartilhar é `/m/<id>#k=<chave>`. A chave (32 bytes, base64url) fica só no fragmento `#`, que o navegador não envia ao servidor.

O link de edição é `/m/<id>/editar#k=<chave>&e=<editToken>`. O servidor guarda só o SHA-256 do token; ele aparece uma vez, na resposta.

---

## `PUT /api/mixes/:id`

Edita um FWD com o token de edição.

- `{ "token": "…", "check": true }` só confere o token: **204** ou **403**.
- `{ "token": "…", "secret": "v1.…", "tracks": [...] }` troca o envelope e a lista de faixas, de uma vez. Faixas já salvas vão como `{ "id": "<id da faixa>" }` e mantêm links e reações; faixas novas vão como `Track`; as que ficarem de fora são apagadas. O envelope deve ser cifrado com a **mesma chave**, pra que os links já enviados continuem abrindo.

**200** `{ "id": "…" }` · **403** token não confere · **400** formato inválido, faixa inválida ou id de faixa de outro FWD.

---

## `POST /api/mixes/:id/forward`

Alguém (que não criou o FWD) encaminhou: soma um no contador, e o assunto ganha mais um `FW:`. O navegador manda isso uma vez por FWD.

**200** `{ "forwards": 3 }` · **404**

---

## `POST /api/tracks/:id/react`

`{ "kind": "fire" | "skull", "undo"?: true }`: +1 (ou −1, nunca abaixo de zero) em 🔥 ou 💀 numa faixa. Sem login; o navegador lembra o que já reagiu.

**200** `{ "reactions": { "fire": 2, "skull": 0 } }` · **400** reação inválida · **404**

---

## `GET /m/:id`

Página HTML do FWD. `?novo=1` mostra o banner "link pronto" e o link de edição; `?editado=1`, o aviso de edição salva. **404** se não existir.

## `GET /m/:id/editar`

Página de edição (`noindex`). Lê a chave e o token do fragmento `#k=…&e=…` (ou o token guardado no navegador de quem criou). **404** se o FWD não existir ou for antigo, de antes dos links de edição.

O HTML vem com o `secret` cifrado; o navegador lê a chave do `#k=…` e descriptografa assunto, remetente e mensagem. Sem a chave (ou com a chave errada) a página mostra as faixas e um aviso de "mensagem trancada". Prévia de link (Open Graph) mostra só a contagem de faixas.

## `GET /go/:trackId/:platform`

`platform` ∈ `spotify | ytmusic | youtube | deezer | amazon`

**307** para o link direto da faixa no serviço, ou para a busca do serviço como fallback. Faixa ou plataforma inválida → **307** para `/`. Detalhes em [ARCHITECTURE.md](ARCHITECTURE.md#resolução-preguiçosa-gotrackidplatform).
