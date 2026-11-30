# Painel Dra. Bruna — como publicar

## 1. Supabase (banco de dados e login)
1. **SQL Editor → New query**: abra o arquivo `supabase.sql`, troque os dois e-mails (o seu e o da Dra. Bruna), cole tudo e clique em **Run**.
2. **Authentication → Sign In / Providers**: desligue **Allow new users to sign up**. Assim, só entra quem vocês convidarem.
3. **Authentication → URL Configuration**:
   - Site URL: o endereço do site no Vercel (ex.: `https://painel-dra-bruna.vercel.app`)
   - Redirect URLs: adicione o mesmo endereço
4. **Authentication → Users → Add user**:
   - Você: "Create new user", com seu e-mail e uma senha, e "Auto Confirm" marcado.
   - Dra. Bruna: "Send invitation" com o e-mail dela. Ela recebe um e-mail, clica no link e cria a própria senha.

## 2. GitHub (arquivos do site)
No repositório `painel-dra-bruna`: **Add file → Upload files** → arraste **todos** os arquivos e a pasta `api` → **Commit changes**.

## 3. Vercel (publicar)
1. **Add New → Project** → importe o repositório `painel-dra-bruna` → **Deploy**.
2. **Settings → Environment Variables**: adicione as três abaixo e depois faça **Redeploy**:
   - `SUPABASE_URL` = Project URL do Supabase
   - `SUPABASE_ANON_KEY` = chave anon/publishable do Supabase
   - `ANTHROPIC_API_KEY` = chave da API do Claude (console.anthropic.com → API Keys). Coloque créditos em Billing.

## Segurança
- Nunca coloque a chave **service_role/secret** do Supabase no site nem a envie para ninguém.
- A chave da API do Claude fica só no Vercel, nunca no código.
