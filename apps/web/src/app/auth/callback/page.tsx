// Ancienne URL utilisée par les e-mails de confirmation envoyés avant la correction
// du flux PKCE. On réutilise exactement le même écran que /callback pour que les
// liens déjà reçus puissent encore être traités (code PKCE ou récupération).
export { default } from '@/app/(auth)/callback/page';
