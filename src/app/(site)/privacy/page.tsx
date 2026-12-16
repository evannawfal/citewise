import { Legal } from "@/components/site/legal";

export const metadata = { title: "Privacy", description: "What Vayl collects, who processes it, and how to ask for a copy, a correction or deletion.", alternates: { canonical: "/privacy" } };

export default function Privacy() {
  return (
    <Legal
      title="Privacy"
      updated="December 15, 2026"
      sections={[
        {
          h: "What we collect",
          p: [
            "When you request access: your name, work email, website and anything you write in the note.",
            "When you sign in: the name and email address on your Google account. We do not receive your Google password.",
            "When you use Vayl: your project setup, tracked questions, stored AI answers, drafts, chats, and any contacts you import or look up.",
          ],
        },
        { h: "Connected accounts", p: ["If you connect Gmail, Search Console, GitHub, Webflow or a messaging app, we use that access only for the features you turned on."] },
        {
          h: "Who processes it",
          p: [
            "We use service providers to run Vayl: hosting and a database, email delivery, payments, search data, and AI model providers. They receive what they need for that job. For example, your tracked questions and the text of a draft are sent to model providers to produce the result.",
            "We do not sell personal information.",
          ],
        },
        { h: "Cookies", p: ["Vayl uses cookies to sign you in and keep you signed in. Your choice of light or dark mode is kept in your browser. There are no advertising cookies."] },
        { h: "Your choices", p: ["You can ask for a copy of your information, a correction, or its deletion. Send the request through the Request access form, using the address on your account."] },
        { h: "Changes", p: ["If this page changes in a way that affects you, we will update the date above and tell account holders."] },
      ]}
    />
  );
}
