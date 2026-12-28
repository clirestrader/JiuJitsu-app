import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    if (req.method !== "POST") {
      return json({ error: "Método não permitido." }, 405);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authorization = req.headers.get("Authorization");

    if (!authorization) {
      return json({ error: "Usuário não autenticado." }, 401);
    }

    const token = authorization.replace("Bearer ", "");

    const callerClient = createClient(supabaseUrl, anonKey);

    const {
      data: { user },
      error: authError,
    } = await callerClient.auth.getUser(token);

    if (authError || !user) {
      return json({ error: "Sessão inválida." }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: perfilAdmin, error: perfilError } =
      await adminClient
        .from("perfis")
        .select("papel")
        .eq("user_id", user.id)
        .single();

    if (
      perfilError ||
      !perfilAdmin ||
      perfilAdmin.papel !== "super_admin"
    ) {
      return json({ error: "Acesso permitido somente ao Super Admin." }, 403);
    }

    const body = await req.json();

    const nome = String(body.nome || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const whatsapp = String(body.whatsapp || "").trim();
    const academia_id = Number(body.academia_id);

    if (!nome || !email || !academia_id) {
      return json({
        error: "Informe nome, e-mail e academia do professor.",
      }, 400);
    }

    const { data: academia, error: academiaError } =
      await adminClient
        .from("academias")
        .select("id, ativa")
        .eq("id", academia_id)
        .single();

    if (academiaError || !academia) {
      return json({ error: "Academia não encontrada." }, 404);
    }

    if (academia.ativa === false) {
      return json({ error: "Esta academia está inativa." }, 400);
    }

    const appUrl = Deno.env.get("APP_URL");

    const inviteOptions: {
      data: Record<string, unknown>;
      redirectTo?: string;
    } = {
      data: {
        nome,
        academia_id,
        papel: "professor",
      },
    };

    if (appUrl) {
      inviteOptions.redirectTo = appUrl;
    }

    const { data: inviteData, error: inviteError } =
      await adminClient.auth.admin.inviteUserByEmail(
        email,
        inviteOptions
      );

    if (inviteError || !inviteData.user) {
      return json({
        error: inviteError?.message || "Não foi possível enviar o convite.",
      }, 400);
    }

    const novoUsuario = inviteData.user;

    const { error: insertError } = await adminClient
      .from("perfis")
      .upsert(
        {
          user_id: novoUsuario.id,
          academia_id,
          nome,
          papel: "professor",
          whatsapp,
          status: "ativo",
        },
        { onConflict: "user_id" }
      );

    if (insertError) {
      await adminClient.auth.admin.deleteUser(novoUsuario.id);

      return json({
        error: "O convite foi iniciado, mas não foi possível criar o perfil: " +
          insertError.message,
      }, 500);
    }

    return json({
      success: true,
      user_id: novoUsuario.id,
      email,
      message: "Professor cadastrado e convite enviado por e-mail.",
    });
  } catch (error) {
    return json({
      error: error instanceof Error
        ? error.message
        : "Erro interno ao cadastrar professor.",
    }, 500);
  }
});
