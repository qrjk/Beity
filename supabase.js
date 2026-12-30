const SUPABASE_URL = "https://lwotgywwmqjdawxtjhsw.supabase.co";
const SUPABASE_KEY = "sb_publishable__SQNgehqnLwjK0uw6XLrpA_DkTRjtTm";

window.supabaseClient = supabase.createClient(
  SUPABASE_URL,
  SUPABASE_KEY
);