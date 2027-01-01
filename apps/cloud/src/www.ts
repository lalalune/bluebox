const STAYS = 301;

export default {
  fetch(request: Request): Response {
    const address = new URL(request.url);
    address.protocol = "https:";
    address.port = "";
    address.hostname = address.hostname.replace(/^www\./, "");
    return Response.redirect(address.toString(), STAYS);
  },
};
