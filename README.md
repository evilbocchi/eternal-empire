<p align="center">
  <img width="350" src="assets/brand/Wordmark.png">
</p>

# eternal empire

[![Continuous Integration](https://github.com/evilbocchi/eternal-empire/actions/workflows/ci.yml/badge.svg?branch=main&event=push)](https://github.com/evilbocchi/eternal-empire/actions/workflows/ci.yml)
[![GitHub](https://img.shields.io/github/release/evilbocchi/eternal-empire.svg)](https://github.com/evilbocchi/eternal-empire/releases/latest)
[![CodeFactor](https://www.codefactor.io/repository/github/evilbocchi/eternal-empire/badge)](https://www.codefactor.io/repository/github/evilbocchi/eternal-empire)
[![Discord](https://discordapp.com/api/guilds/1217488177862938654/widget.png?style=shield)](https://discord.gg/https://discord.gg/haPBmCSvXt)

Build your money-making empire. Uncover the world of Obbysia.

## Status

This project is under constant development, and will not stop until the completion of the [EJT Difficulty Chart](<https://jtohs-joke-towers.fandom.com/wiki/Eternal_Joke_Towers_(EJT)_Wiki>) (at an arbitrary point).

However, note that we strive to maintain things in a stable state. As such, changes in this repository may not impact the main distribution of this project on Roblox immediately.

## Setup

### Prerequisites

- [Node.js 22+](https://nodejs.org/en/download)
- [mise](https://mise.jdx.dev/installing-mise.html)
- [UI Labs (recommended)](https://ui-labs.luau.page/docs/installation)
- React DevTools 4.9.0 (optional): `npm i -g react-devtools@4.9.0`

### Build

To set up the development environment for Eternal Empire, follow these steps:

1. Clone the repository:

    ```sh
    git clone https://github.com/evilbocchi/eternal-empire.git
    cd eternal-empire
    ```

2. Install dependencies:

    ```sh
    mise trust
    mise install
    ```

3. Install the [Rojo plugin for Roblox Studio](https://rojo.space/docs/v7/getting-started/installation/):

    ```sh
    rojo plugin install
    ```

4. Run the environment:

    ```sh
    bun run dev
    ```

5. Connect to the Rojo server with the Roblox Studio plugin. Changes made to files in your code editor should now sync with Roblox Studio.

## Contributing

We warmly welcome contributions to improve Eternal Empire! To contribute:

1. Fork the repository.
2. Create a new branch for your feature or bugfix.
3. Make your changes and commit them with descriptive messages.
4. Push your changes to your fork.
5. Open a pull request to the main repository.

## License

This project is licensed under the Creative Commons Attribution-NonCommercial 4.0 International License.

**You are free to:**

- Use, share, and modify the code for personal or non-commercial purposes.
- Create and distribute mods or derivative works, as long as they are not for commercial use.

**You may not:**

- Use any part of this project or its derivatives for commercial purposes.

See the [LICENSE](LICENSE) file for full details, and thank you for respecting the work that was put into this project.
