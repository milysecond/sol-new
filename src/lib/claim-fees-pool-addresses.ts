// Precomputed candidate pool addresses for recorded mainnet tokens (v1, v2, v3).
// These only save CPU time. Fees and ownership are always read from Solana.
// Newer tokens are derived at runtime.
export const KNOWN_POOL_ADDRESSES: Record<string, readonly string[]> = {
  "12HPQ1Pij3rbhaKL8K8YpDx2j2PDSooyjxKuB3z8uBrm": [
    "9w5NmJNyERBqhY4H2G1MmXWRcfxCr25XmyUomumFrwY4",
    "2MnyPvmaGwUaA5jwA9wBkVzHfdT7Zii4WDnti9wXhmkK",
    "BwxgUP74pczxtXzddLv9gsRH7eW1xo9kigWquPpSQneq"
  ],
  "2KecpawV7ywSMvGZhS5qWN4kHNdfPZo1S59X5tESn69k": [
    "3mmH2AbesNCrcXnT2mEZpCaDB4NJPMXcS4oZsWEF3gwB",
    "Go4Ce6Q2is1TdqKedK1usWBBNvBXsm8HBsmKv7EUWbG9",
    "C6FdJ9mWSViAsQPBgnfqPERRmqZcHSakz9hHavAqYFms"
  ],
  "2PBB5XHNHd46A2tvgDNqpC2KKgx11EXk6MhMutSSVvYd": [
    "FNuUgbhjQj1MySaeRoBW9MzmiMbqt82F8jEh9MGDEnQt",
    "4AuBYPJxYZg1LtYbgKD2sWno5MZr1m8T9RnS4NqfRoK4",
    "mP7mGDGavkXnd2zKtQMojQrVAdKzhzyGguAMyKKQ6y7"
  ],
  "2rw6wiFPV75xQX3Sgk9phnYrdBbukFJjcRK5bxGxTDhp": [
    "CKM3rf7oydwG5jGaC5iRjhk5aSpTgTz8LhbiB6KRWCfx",
    "C9cQEiAicTFaBjqe2TQTogbrmkeTdTfbDdmfP2qWtQPZ",
    "AEouWcrcrQ1WZpHMDLYRLTHXRs1HBbmes7kPkBkhvm6k"
  ],
  "2xLNi4sY5WS8tEdVQ3vqsADoU3GzboMZv9n8PxC1czGU": [
    "4Un7bzWckvSEJ17bjTY9TTfrPApgqYzKUYpgcmWQc7Kw",
    "GRvrCQ9TQhXpMa821Roxg3xLebuhq2co5HDmYEGZSPHu",
    "CLYXcc1J6JkxdoQy32kvurScNAVmaWYDdKWxoFGt77HZ"
  ],
  "2z8VzHpa6ApWDwjWLUN5VQaKqwSvdRKyrNKfKK9KMYfr": [
    "A7DM4LaS8L8QDsrvD1pz19nS5sN2gxJ8VSZXeGmDVwdy",
    "CroeUg1YLdeqSS1ZkxfFYLZjgj2AfDBcPc2jDyfMJo9h",
    "EDSE8jCr1NdMgeMK1vZE9cxgwuLVn6UN83RAzgF9W81m"
  ],
  "33hyNVpu5owEukKUkWZzZG2pt4zCe7sVQVm9erD5fomo": [
    "4G2aPP3cc7HsAy9k222xiDvjCY7q5uLfZSjzgP6SMm9U",
    "EyqbCChLFXYr4pyJJjmh5aKHschxY313hVkKK9JHoMmp",
    "DJRUVoW2VSzT1s33hdDWdPXBU2LyhbbH3ot6t8yJRkDv"
  ],
  "3GJUFfutVa8U4DPAEtVAK3AtZ1C4UDM9EEugEZJEkfxc": [
    "H2yMv5PDbasNwBGeWoHViQm39YKeHse3bCr6MGpPceYJ",
    "GTm9KXhM4Tbc6uD1pM5X15JUnnkDqTjUwVUi6fF35P9N",
    "RsV9FoW5AzTX6QuEc4qE3ygQKanGigDypj8Tkm7QfQB"
  ],
  "3KMmDLnQs4Wnw25URTGBWD6L2sF32LCbGSS5tnvvabzX": [
    "FoSA8eBfN4nHVsEE1unTSH9CmqoEPaEPkAXTaQ72heKC",
    "2cj7z2TWnpfrAa54HJ3wCpckqWnZNw6X9KzGkHgT1RxV",
    "3b71Lm8MsvGgaFkgERbtAFmGKPcmMKYhs9mS1XY1zXde"
  ],
  "3LtGxUp29w1HGKDTMtKx5qKfZe3x663KgLaBG8wftTCn": [
    "3pV4DKPpHAAGdZrL65uVSqfg888N3AAVf2VdNzQaAPpC",
    "7ayUEpaF1X7HpqMfSZztu2sQDnqMiuTxsCEs6JPj3hrw",
    "ApNYX9Cs7snXqDP6MmR1YoAMU4r4QrEKj8dc76Tzg6wS"
  ],
  "3SubKzZNSFZ2rAV5MdVQGAoSMQSkHwUTt45X7GjLfDzH": [
    "HVjHfXrRsqfjDch7MLHi7E7ExpHy6znJDt9cZjrutyVE",
    "AL2wL8PWXaKQGM8hvWLZaCw3JdCQNvdQbbTN1GY29CV",
    "6tQcjBXKz871M3iaAnxAHm3fmUFzMFKckoAhVzgtRjDC"
  ],
  "3T8Joo8mryVrphS28x2aeWGqt5DyqPjansTgmvq61eYZ": [
    "GRbBcoVpFTi5H4LN49pFufMWXngwzc2BbYsUAcsYEwtL",
    "57AKdyZvpJhWbGqYDYHuptPt1FoP2Xx5YB1MdbNF5HCc",
    "hX4RuTRMNPefBjvse4z6FoPWwc1p3yeUigbAnbRECTS"
  ],
  "3TXZx7T2AzPiJtcAU2cbx221ZKhKPS2Zusd3wPFtoken": [
    "v6wanoRxczczMVYgsf1qNC93kc5qPDPa83KrxCiRjaY",
    "Eu7R5k6AZXPMzq1gGF1qLKAzLAZRoAHeVxmJfo7yq12k",
    "3cy8teFzQtAT4KjfsmeF4qw9XsTrbRFSAYPLB7bKhT66"
  ],
  "3aoYG3X3ZJP7FRQwFDYJM7SrzcXWJK4HsByNgBXoLTXC": [
    "6oD1UeTFaDXBo2j14UGyWshEbSZVxxd1evAxThrfrmK9",
    "DnSWHYe4TMs2FbdS7Pz2BVhnd2euJREYQhR4WLFoM8F8",
    "5ChCv7EoJSTqu632y82qxNKiyRC2hCvBi9qiZS2452Hy"
  ],
  "3asEWPbC1h2cYz4yDSHSSG5bjSWUG6UrEtJoDHFi5Br7": [
    "GSz5zQxznuBGDVz59FgCLfjrqfMDwx2NvUqhTyS4V8Mf",
    "3t8NYJdC3wkbizNAbf3eHcsHKGh7epTD1A92PBec9Vix",
    "7KhGgS2522QRQxkpFn3DRdaWcf43SnvUAHcxbfRJa7Zm"
  ],
  "3dXuxc7tuqLzyDnitkdppnU6o8u1TXjZxyzG51ddrwrp": [
    "36d2p7JysZpGNVaGrfukSYYnJekwS7m86NGejakJ2JpC",
    "6Z7eVzbsFZGB7yUGGyYdRsSTUgqNsmGFLZQnZa1e3V6e",
    "22URrKJNGSLowE6nxmoUxxiokERJY4kaqSw7YoQoWUvW"
  ],
  "3u7po3u3rNoUgcWTw8Xqv68UNf9ibrRUVGg5SEbZctNy": [
    "9PjgKLMBpYpDCjK1JJfBcLD7tcnoyoirw7FxESe7WUmz",
    "3PgWpLiSAVnU83uU2FqDoxsovTJWodDLwqExe1FyccWd",
    "Bx2Av8VTz9GoJX8DF4dENApFtudC9iAaeCffUfuGb9fb"
  ],
  "3zR7YDutz2qq1mXeLjCDdcHF1qT8DvEywejYmx8PBG92": [
    "5dwtYoDAJzw9SvBePQFmYPvtoC1h6vu23EhEcLiqiDS9",
    "7xQCgh3DupcauN8jzAVZicyURcdg5nMxh6WZoAAksRHN",
    "H35jRXHdUwDJRx9yemgwNCEv4MqL9DqfexAwoJQ2cgCq"
  ],
  "4ExP11EwG8UJJDVc1u2UqEhDEptRL6dKQ1W6wSBhZ2WR": [
    "GLYhq7o4hCcrVaWtPKuyX62F9Zjv498cuopTwYL6sV1w",
    "FYXB85ZvAVAqsWxbvf1JapAVzLxRNMwyEonQZCn9HJPZ",
    "8ikrQrTk3qYso4A6ezuFWMdB8UuZPSZPeRmLZKUxuUz9"
  ],
  "4GMbY8ahJEx7CVPqebgprhHQsRzdaaSe1CowM9MGnrip": [
    "ETNugvTeXGXKfLVEh3vBRGS8uZEFqsvEBA8L6XP6sGv1",
    "7CTEMKZbTt6Dqootj5LaNyz8JjV6mJGdvFwSiZViHZvL",
    "6NX31fUYfBDuBtrg1qj6buqwhmU3pYobanK59Vmvqgxj"
  ],
  "4UJWRE8We7SJe3ho9wbCtiW9jaSVbrSinKPc6Bd6bryU": [
    "G23GQbLrmMoo4wowKnfha6AvcVBmhnbTUUpyQ7i6eV2v",
    "FVrL9ochCuXYRgYL3BLhrQJ38cJWCDce4pYa3WXwAWK9",
    "Gz1VxzcdBtmK4YE5tWYbuMLqrVhedrjftoGtnViYmvjX"
  ],
  "4qQnMucNuc84aCwwKUA8Zu3MFw15Nq1XGxbMg2ndJyHy": [
    "6orsiKunfPijdZzyNAh558AsZkTTTNHvmZ9qYjC9S2Lg",
    "2ovRpo6qn4g6zdjUNufkYft5q3A9LcDLrkH2zvgyjqmx",
    "4XtDTTjcZyUonhUFR1Pi9av36wEJL2w3XFFJsf6t7qyZ"
  ],
  "4uNqar2f7MRvmDzPaEsZLFka6XUbTEBq9f3TmFRA9Tp3": [
    "7Fyf1eHm2eS9qxiYRXX3bMQrqhYPfTvG9eBRjstF2hRL",
    "3iT6ADPky3ULYeEU7bbGqLjr2asiG6uxxr8HnoL6scan",
    "CFnbaNevTfcvthv1tNF6J3HCTKxfeWEkKjiPcvKWUJcN"
  ],
  "51RvEMAmyqDbe5fYAqfsZRYBKiUy9LatcDW57efhVeuB": [
    "8zfKLLH4wHVWrvS5z7guMymj1ppUHmu3jbq8ySiKeFmJ",
    "GJGCqW7U4puVxRtAJN9fNsdtBKz5u4sgTmkC6yniH2YB",
    "2vcpFwNwUh4HKF8JycAkcKXrknWorESZ4uUGKMWYgTCC"
  ],
  "51j67LPvn2d9Puou91d2ebrukUoPaBXqSbm4GZNyJX9n": [
    "7E1vXTTby8XqEWQQmUNtUuswEDbB82E9qzEqTpzLQNFw",
    "9e4SYi1Dzou4AthjszP25N1S2kZJJ7obWf5QM1LTxxyu",
    "DmGmef7kMPig2vKRcYSqsH4ojxruxtFadr1xB9rjeKND"
  ],
  "57jMoXgRLS162T143nvn658M29d9mu2MBLw1fwYWHxPk": [
    "DbXdBox2nDuebMPiLu2ZSqUidPyn2UFTduMWACm4Mjv7",
    "7gDkitWUdR2YQtoFfnqhsMsGqubseL2UP6mT4k6HGzX3",
    "29APaBn7iiHtvxV9c4E2Au9Lg3rzW1ioFB2xUpzzkyQd"
  ],
  "582eP776X8Xzng9crCGsi7k7Y6XXNGdaAwmLqnwBaWQY": [
    "Ef4FxZoDb1vaj6n1uBtswvCsR4h1mwVQ2WZXw4obuzMU",
    "FXsnTngfg9Tvafi6TEEt7Hpra5hAapvEV7PGEaV8qdsr",
    "4EZGutYMQBrabRPRPCWEGeasVu4MCqbc9L3vz2EekEry"
  ],
  "5QsmNVk89cEJnjiTtwCbfLzzZQLJ5fSwkgnWi7gxB5Je": [
    "HKQ5S238AHXnSpwdHKcuwBKjCV8deoff7Qc4T8ifXLBx",
    "GSrTWj3vzKpXJsb1QsF5CrHHKwnqicWN7BhN2ofLgrFV",
    "3EBGRMqg5jesETBM3TQB2XR2ASuNAXgiFbtjDmugCkXa"
  ],
  "5SeyWQfySpnWky8mMWhAL34MoXy9mX9cYVYwek5hyjr1": [
    "7jmFt76AYFa5GRnEayxPFGvFysqYuCtk4eSy9SUB71ax",
    "FaFw7xcjh3gts9Nxu5VsqLhzJoxaLL6et7Qq8X5bxG9G",
    "6sXvWnZhqoEyPpdiP2qVdsgHHmrohudgkq1r4cq97svw"
  ],
  "5XQcCrVy57V4iP2u8PateCGk3a1DHfEKMSPagPJMYniG": [
    "HfLacc6Dr57STdGG3fec5VZkYFksDXC5Tq6Ph4HQqtea",
    "GDN6kR5n8xtPJ55V8V5AEd5UJyT4iaQ63cRPDuSjFA5q",
    "9uwFymYNbWim3GZcuEEyEjtWUnAqZHBfMhvv4F1UmPRG"
  ],
  "5ZK1V3JLFW4d74W3CG8ktiX1ey2yhh7cetwDciLPUdGB": [
    "BW4ELBw7F4aywQw7QD2fABWyw9UxyiveDBp6uZs87ahY",
    "2M53eyVXCEWnMR6KvRDFFDvTtEjDWeZXyUiqa55A3r7z",
    "GQVKmXo8MpU7Hc4BgcySh3aqs8kRE2UGBnUQLP5U8ApP"
  ],
  "5bobz7xgetAgxNu5JcNDHnWLi8je16R7dwEWv7JGdf61": [
    "BedmfmZzE8Vhimv3Tnapq3uBecA8BFeqxGySQGn9sZMM",
    "G69aJktDaGodcFJE9wFS2vHuqQyptrqDWdd3MLNM6NmW",
    "F2NGgZXdFXfh4qexTmu2HDcDHNqmrYVC3HD2N7C9WHe3"
  ],
  "5pUy8GEMZaRnepDt7LUgruP9Fkfbj3bdFcn46MEhaCDm": [
    "8HKKD15WSUpGduGLnEqbzUpbdsEyzHVWNg481bSMDecr",
    "FJdqs8hDx4o1wyDQYsPZyp8Rkm1PYzReLurwX7F6k6Bh",
    "2RoNLFiph8MRsrEnPJAcsznR2ajMFeu4ZDv8t11w26if"
  ],
  "6Bq3BZQkzb6ahHD79wtnJaj477JAnkXghq15JFN2Rw6J": [
    "2fL5NKLSDqvu5uATu1B8gTx396JiRgVJqSyh8cCGHVfj",
    "FpGQkXDBygcdVuvHAxt6itDB5EPVMi1WCz2rHs4hfrz1",
    "6E8dXXXBuHhWZh3UfkT2KaNkWMzDJVKTrjKS2pNXnvhS"
  ],
  "6MHyehH9GNtdVYBTHNBt9YYjJKB79fus8hoeqx7FuZqf": [
    "FCxJJ5Mce5oNNPqncNaZE1rZaTo2k7K1P7kpeQ8JLueu",
    "4qNWcxDNKrhE7X7u6wuEjJpCSP7nQb7s42nZVY3kwCKs",
    "BvBRRLrtjmVH48Hk69PNFV8HqfPHjGdP4d2h8pFJRkBd"
  ],
  "6PpPAh2SRoL1itNkKUnYZHGvga8kQKmoLyNxNhi9tMCk": [
    "6vBcEPMCC8K25ruwgcg5qCr3g3ZxM1tXUjht7sEanPso",
    "CNCLQbTqTup1f73QKDUZQRmaBi19FoZatZsxkK9J8XXZ",
    "8Ksad9rKRsCQREdkq7FwpwD5sVas6ZSGQPg9xCfAJam6"
  ],
  "6peMZLB3icXzmiaK2ciE82npdqCMfrduLgM3zKB4DPq": [
    "Buafsfb1Uz8CaspHaS12Ub8e3HtpfzrHuttN2hfntatT",
    "jcuSVMy4E9E23LJZuMXMchF6AM6teTv9cCYVw19k9YF",
    "2uEMjy3syFMghVQLH9hvhP73MiKhTa6zohGcdPdUhcDW"
  ],
  "6qNcvNC7reVjjCKdmvwopeCa6ofuM15DwEBDBA61MEhQ": [
    "2ntL3Po3nZJ3WZ2pqzbx8g2y9v3yKi6Mz2dKQx6oSkLg",
    "FY1kuhopVKZCkuxvjKoMAFexzsNYJyUCTv9v9CBbBkNc",
    "8cm11dNJH45ADYKujiotLb2ixh7Et8gZobmn7Trgdo3p"
  ],
  "6u44ncFW3m1AqPMZEXVWrD9hwQw6Jy32bXseycfhrJi8": [
    "CQT75xnkzaP4remyYhVhD7dYZJCf3f2PtoceFNBuTksk",
    "FHFXgYXhKdehUsdRjDmukXuaFMWiUAMgmQeasijBMUgb",
    "6Ttk9WLfwqLFjVem71t9q8VSjBv2pPTkJrK6kpaBjWge"
  ],
  "6wDkrSNxz5rFtmjiPkKsm38Sg2u1qkEQ6mU4xuJ8Lpay": [
    "HJaGjYHBsViGrZ1ovs6WYTfikgUreDeezYxJEkpkxNuZ",
    "GJennYWXJqCEroebF8xeycHfGfPMNbgQeDtfwW2GcWw9",
    "2nVvAgs27Vp4B21evhZqyfLiQ1NZbAYBuFut9fVkvkk5"
  ],
  "7AmU9spMG5a53UN2gzg56aothRT5pXfB7mKmipYXQQq5": [
    "ENrdbQ3kbkaLM1Vnx7sB1Uh7j1MUWgrKJsmZptnE92HZ",
    "8eGu3KWNs2eTE89SPe211hYR3yN6dbV7XgtsjgHHAaXg",
    "F2sZxNY6GKJVh6G7BQYnQAfFo9sSyqiSLJzYYHJeR1Jr"
  ],
  "7Qvcvoy3jhHfVUW9SXRrwhcSBfH3zWtRZuwAVeNvaacg": [
    "6nVeJJJHwwwWVvmFpqiUcc9CpuY1nt66VZJsUZiUi9aw",
    "2KevabXqtuYZt8K3P7DLXYKatdsrnUydvMQqw39gNgyg",
    "3N5U5ekJhumSUPTZGFjo2Xgy5tbKYUmhzVAeNkBqF2HQ"
  ],
  "7wYaSeUFcf9LWmuQUMyCF38YoJ3jouJoraVt8wrmjzwa": [
    "BP77UrGWbFuPpCwPm1kT17YU2y6dioU23c1Zsd6zo6si",
    "2b63nDhKNxR4VpNxmh2L4p2g9pt5VADXuSd6iXCcaWvZ",
    "E1R7UDJYS7sqruv7tQtsVDjRVyTTbYS7wbKuQHnqjRZx"
  ],
  "7zqBf8bYjwA4HDL5K5tTTHdjtDQ6UqhXnAEtoUFUEM8g": [
    "BTdmQ47hc99uN8z9oQ491oqN1pqXim7TgcyRdv9kzi7i",
    "Dj5qW7tKxPai1c5vqL4SUQiWos832ek2bomuqjLCoiQq",
    "12zNRzFdpB5Af31goi2wNdTjLcMRZE2Emqfx5z8eWP5c"
  ],
  "87Ami2k6Wmu9d3VYP2p2nAFGzX2A6bZfU2RiK8GXhofn": [
    "AzeHfBZgvdsmoz1bFGzEjwXhSkdopinHL5sqSgqvH2Zs",
    "GD6vmKAfTT1w4zXUHBk5fa3F7ezq9Rkbia18aN4sKXjo",
    "GNUJpeEnGH3Wdde9NA5AfaSQenuNfoyRYLhx95oYsTKv"
  ],
  "88fRxDPfQ2MCEkn3ti2SFF3LLyipmcDHvc6koya8NL9u": [
    "G5HjDfVAmoPvMDkxCasXpeF6vZe6QXvzPQ4QnMmmbjAo",
    "8HJpce13uqpsfavftXDnqDSHiVL8dRjUWVunLDBwnXXs",
    "5yuG7qh6YHGRWKSQfCgf5NpAfHFtmccCce7gMpnaQJ3u"
  ],
  "8At8NLiW1xdzaMk34XMsk8ywXTXPSb9J2bZBJC9phzki": [
    "4tPjVYcRieYXmo5izPrEHAUCe1DBvBE8oqyFSk45vz5t",
    "3PCSsjdsJCSggHnbCBwfGbe46WhkLwu6WKnSNpmcpVx3",
    "GNoP65NeQF36emLrRqZLw9DoBqzXhP4Mf3MWP9xevcfr"
  ],
  "8C4JgPd8pZkpALhdUmV2BVegGc4u2nHgrxBGAe74K58Z": [
    "ECPyx5X3PrusxEs1RadxMuipe3teR2gGq3AN4ntVkwhV",
    "BubyBvo8zVvvqHfJHooj8Keq27Nkttag3brdr7Hhybxi",
    "8GMeUZq2UHcscx6gsGDXzZVjZPbE5nk8qPjBT6DWS8jr"
  ],
  "8KW3CigHJN9e1aHgkxtxmeNS2TFC7Hz6Y3sX38LnN8q9": [
    "DdJm7DCUP6FRGuABJ6gHuUnCjAopoW9ZTvoNtRTSBM3N",
    "5SkrLEf6H7CKppcrAAWRPHz9LN559h49v44m3jKbSAhx",
    "GWnhGW2Dv724Y4yp1S4NkneVoKwxDsaZdiPkqSmehmrn"
  ],
  "8Kpbj4s8bK5NYanwF5nFuyxhwYJhJ5an8PbncojFinhg": [
    "72gr8J1QbkgHjoLdoJKxfSryXvTBxyzmpm32QEVaFeqo",
    "5HgMYeRwP62ppnEXooVtp5teSAfTMuMjqwuDwtHVegNL",
    "HQCfP7Z57sEdf8uak594pfW3wf7wNq4QRpCb3zN5r5CG"
  ],
  "8YCmZM1EQrSE7MCgiMkBLWceoY3gFnX1ngp81DYdMWDQ": [
    "HtzQwmjhx2NeJrC4oQTjbZuUqv5DytPhBPUqk9uXMskG",
    "95UcANxgqdWrr1AbTYtzmCKFyfzoJjR792qp23XR5bZ7",
    "BMt4azGpEWRMvuzEXJV8xmBsDwfQrGkYkZAKkVZ9ktEZ"
  ],
  "8gJrsTy7GjWjRBJeSwkcH5mjvgLKMn48gZyBLzG9WRkG": [
    "H1jqKSbesbVBxxuhALn3UNrguNfcyxQ8hcjLT9u9VPNk",
    "7X1ok6qsN3wv25paaowZPJUo28Qq5vEBEuDibWoZ36Gr",
    "PJTFNPgmRkAziZGszaP2SgAam5GV2ypwwHaNk6fGVxV"
  ],
  "8oA5B729qfriecApDCgc8UNzsfDMyVF5VKoZUXUBWucZ": [
    "G5ek69r2HidGkHBKftoA2huuzsfbg7eTFtNBXuK8wDjY",
    "CfM6UFNN3bSRZwWNxCjv7x74k6q7MxjswrHNHHTQfRrb",
    "2vCy3FxQMNmL4cYQKUEjTkLHAweWnn9ph92rSzC2RYQS"
  ],
  "8yZcsd4qnKvfK4DnT5KiRskJMjz3BGUNbiXWk7BVQ5XC": [
    "BYrSyCd7tibefdCgmMTxc8CsHo8tE9T62VEKRoTi8hRd",
    "FW5LAoRs8E458FcaoouXGQvqfC2d97xkK5GBDTtJGD7U",
    "3NxZLgADcEEWgznMDVtzLP9aMwQCdK84aFc7McBRKTkn"
  ],
  "97HYLnDcjPDWZNGQzkQbffq7dTnqY3UiBVzGwi3eiygp": [
    "4F5MMQAnfp2E65jKbAsMWh2MFVUoiEzMmr3ezP7uvji9",
    "7BcUJFZUqe4KXp4L1cpAPA4KDP1DyVHrFe7rFAseByJA",
    "5VSjZZivouKxUEU63YEKD1TSbRUHXcGTHDxocsXAChFm"
  ],
  "99AvpKD3VhuyRz66iaq81oXy4HzVt7veryyNjhUueH44": [
    "DXi75VDrQRHQXvtPDT8roFfgdqYpe7YvuoDkvviFqYsU",
    "DHrs4PeQyFu8EyFaLSinfyoehBeA8rsP4NPtqDYvhF9E",
    "7E1Tmg7Q2CLKA9UHzF1gXoka9douXhHX1zd3wfmc3F6v"
  ],
  "9BJzfYLgBnthW2R5f5e81ZKMSy7M9RcUzaWyD3V1shit": [
    "2biBPDhwxmv61VNE2NwnsucL2PF2mns7uDTf4YZ9PSe7",
    "45eEpj1dHfH68cFaRjGLMtEJ7euLXCcBcmXtkjixKhoy",
    "6AighV9mFuq3vCjxaAMN8W5wwc3T9urV96vKK65W6VDb"
  ],
  "9TB5nsuvJr76K56fyW8udQnTUXQPYmFXa4QaDHjjSTNK": [
    "HDJ2ZmVd9rE37H8gycK7XDjdbeRPL4M8gyWeWNZuQKeD",
    "BubrJmHpzs1D2QtJmUMNCfmMr5YKB7KUqQn6SUcdHJ4W",
    "JDK2KAmUExCjn4ThpX8Trrzhn7n1GLo5Gdxh8yHMhsYN"
  ],
  "AB9sz5dBaNjrN1sXtZpNRXHkbbtSqz9SVyTyuJVPDSZN": [
    "FCCsx8x1ajqw1MKu2cRKPK9GmyVKewJng2rEsbm66BHg",
    "2v4DQ2EMTrnKKfSmacKanHS5vZ9bX3Z36hH4JvFcxC2z",
    "CjEwceHmGL8kyptkSmFFGyh3k9xegv1KcXHWBhkghfDt"
  ],
  "ARBDxVkWsf92yy1zcytENU4hJa59JdXyUL8SR22yLcm": [
    "dupLGuWwL4brS7b4tKdf2WWYYKReub2qUvNjqTd6YYD",
    "AbKAU7C8QuUXgGA86hV34cEsvscEz2f9aqtsG5ZoiT2p",
    "7vPVeXUrFgT87ZvTypEh3o6dKB6cKZ1EQmZiJKSEUVzm"
  ],
  "AXHD1GSzK1bJf5YRK9UMEMw4Ff6uvsV84oMyZNSMiupr": [
    "BKkaxPJmM9DpFqbvDG6NZhnMrwpr1TnB5ExAiGxydUrg",
    "32grttCraM8eBZSweyAcz9GWsKJwCLPLsMPMX1sYDGUG",
    "HjL5EvaeHDqhGquLukqntNPabCkT2CWRA7gFqR3kH1C5"
  ],
  "AeGmD1bFqcqrmJ5A8kzNxrGZ7vsd3CgrEwHHXiL64gkA": [
    "59nSyV8pcgZCXHTZvfKiNJNgMnJgXk9wkSHnHBnRFqFq",
    "r1B3AyfUV8ohVsL3cxZZEB4W8HzshTmqUpr1i5t4y2J",
    "46TW4qK552VyeikVGsCCF4Wa1EaEYpUbqW2UU8J3LMXA"
  ],
  "AiN3V7fc6S6VZ4rSj2ACQq6enfm8sf8qYP4Sg9t5PpnW": [
    "2UTKmijZDghbJS1sd7PPrVoVWg9PfdMsBFsThS393Jcs",
    "A8e1VatV9JhtXPtXi798F2DBhV55GhjTqXwqqsT3pQjN",
    "BSsPSGck1KV3JPQ7dwQj71oL4VSdbrA2AEbwMb4RN2oB"
  ],
  "AmUaSm9WhYkM2rKBiVCwVZZLsAAUKiNybESW9Czoy8cT": [
    "F5CP1bnx76hfQiSeim325rzBjxFPnFySqM3v4sDud4p3",
    "9nf1to7Mt6Qpd5Q8JWjxFvuhFBWZPaudzLu7aWgcQiyD",
    "6bjmHMbPpVid4DxTD9hV2sEC7WUwX5TsPYGMDxnGyPM6"
  ],
  "Aw2NttE783GWVxSeWeVZxXZ2vNwrwVVgy1NDEMzz3V5U": [
    "7jbCApBR2hAfed4RfKB6J74NTTUH1GZQQWmPsmQuN9Y1",
    "BSHCThFo48Zcge8DW7fPmXwhhCu7LRQgGp7QeRQ9kmQ5",
    "HCWNdTxmjqcvdLaAor6yYsQMZ5ysMEcZMTubS6rwNGWa"
  ],
  "BDu62Cc8R5Y6EYybuA1QYcsKGkeiwEr8ADk5aexefSom": [
    "GQ5cP8Na58HUV1HFY22i4He2wJSNV5j3V9rMVKBSTzSj",
    "8Ha7ZMazqWkUpE7TAXdF4mbPwVcDs1kmfF7etT3XA4NL",
    "3fucpBtCZYrTAV3GaC8VSqdx4TGow57rR4ge1QuMYRFT"
  ],
  "BQBQbBDsbhFGSxaBNZs4eVsLJY8tc1piwq3q1e7C4vYc": [
    "6RQUxToWtseMb5PTabCemmXv5ggfvqJNCtmWHujHG8Ho",
    "5jZE6LHLCHY6iXujY9oPGoUpQJM1hgAHv4nAfyB9gZVQ",
    "7LLhh4tW9U1sVvCzS7Td9VrNNaTHbCAE6ofbUGJkcorL"
  ],
  "BaAgyFSH859uXBzdZfC8N5i4sSdi8FP4addEZKZf6n8C": [
    "FouuhFNXiEQQSyqD4PoESFggXt2cWDuxo2w6gunLkYkZ",
    "84V4qmbWHkrLTgNh4wKbNfPdf5AvmM25ngsDQR2hC1K9",
    "63BK56ewofMUz3imNsH8aSY5kDE3FiFjxy3vQg24BfR7"
  ],
  "CB13fCYE2zSN1B9EWwiYBr5CZtTiu1Hp6EVhAsseUEmF": [
    "HNVKj1ubzUbfDZ9qaZxfhgSn3ce9PifaE53U928DBY9X",
    "HZTBJ8zeNwbQodtprVrtNwixv7AYkcipu5h9JF5obS9V",
    "7PGwUfPyivrYvVNaXiPP9W4Vpn7RrVASczwf8KE6MVhj"
  ],
  "CBs2Au276JFk266wJ9t5iQaeK1oAwBZsHoTDKnqUDj4k": [
    "4sFu7B2WAkk7UThY9U7sTo5i4AGjnwdYPb1qtcqx6UKB",
    "9mBtfwehyEhszvM9nGxrfrdw8yPvw9wzpLNR3h9WzocQ",
    "BW4adqLFNXtPj5WSGUBiGwtCvL6KvqvziPuf9Mwc5Nps"
  ],
  "CF7FLCzUnhg4o4dmjzFfo2LdayFfEbamT36d3Yvgj323": [
    "GLrkJgLLMXa7QYmufuXZAbjkpsECGfz9FuRedK4JemHv",
    "ynuxmoF72Bo8CkDxFNLzPhUZ9DDTpsj4u7iozxGWYmK",
    "GvzA5UUVP5e986KDPRu3hUE2EM6LihpbT88kRDdsH83R"
  ],
  "Caa43NYzj1ACQQF8e4ceRDmoyNQnNsx9RSUpjMxixoEL": [
    "Gwdshb1cN4Z5HoZo83u537sKEmt3sbhMYEW7YzpwWKts",
    "BQHGC5cvF3sY7DtNP6jo3Qf2ChUL151eyRv3so1VdoLh",
    "AGtdjTfqEF4VcjNCGiZipkGNo4YLXhDaSiyACv5ix4Nz"
  ],
  "CaaAow6FeyQVDXrq5WHV1P72PXNbPLNsoA2AHY3uFna7": [
    "8ogE6cW7GUa7ghXdenm6yG1QdW9bgwPcgSZ4fXU9f9Bc",
    "FtG3nF31z67u93dQhCjTaVjZ5B5CnDq5npQykM9zo9eK",
    "EM9ZEQh2P7qUQnbFkN6AsFrQK8NTmrYFJPLyVHZbhY5q"
  ],
  "D2Rpd4SQRmyGagR2kGmK7ngqN8aCmbh427GfrFJVXb5f": [
    "5S6EJjndqaswfLN4Ynj51ZmvvMhg4iX9B6sjJ5psePzP",
    "FTxG7nxpg27biAptviajZkGw9KV8UoGRpTT9yH7WQETw",
    "6LXozFEiRY6rwkZhk8vhdXMTsvUaEGRdWRqZ8Z6Gr6rX"
  ],
  "DAThshJ9zmxkiEdJiY7owrNbYrQqSidGnPwLQtjpNSuT": [
    "ESf523tCqg2sfKQ1UdDoQiPoKCdX1AoFXs7BVw69rPcu",
    "69Y5AqmGKdouZ1FWofMT6JiNoz5XMFScRUGGjavXzrkj",
    "C4MunyMGHT4PmotwN8E9FNBBiFgTsUyLEJNauEgZK6oh"
  ],
  "DB5nUe5s6YjVRpRfNWfx3C6ycigF4mrbu28xjyUYcNis": [
    "2gXBN4GsEhFAGgFNzWo4s4DzNJdc6Dyy6Zt7o3ue9kxo",
    "BQHpYNAUCgNYLTjpFFShMs7RDMSxEmqTJexTVX9g5PAg",
    "CHnNSX1xF3HxH8KutYrX4iBW6dXJg7hi5huWnp7chVY5"
  ],
  "DGgchoi3uZ586gCxCBekpkFRFCdEoCU7tGNNEV9UExxV": [
    "DFmAmbAF6dEABeCqouZ1cWYa66LdPq7K2bGPVfY6vRrx",
    "6UVwgboEzybrUku9bCAA6u2CSCpJtti2Ysz2z5ESqinb",
    "9WvdzoCAK2EfZZZNqoDKqZRnJv42GV8Re6PZ152u5KE1"
  ],
  "DQoXb3kXEB9GktH67J4T9HeYexb4Suqn6osSKLU7hMvf": [
    "7EpxscGdajj2KJiwtJJkt1aboosYD9iToy7epAkyP231",
    "2BqnWqUK1uLMC8whbHpEdRPu1dtVRKgk66NpvHQk4gjN",
    "Fw3KTNsduiGq1YUD1Ruo9YgGUT7qadvnPhh8aJAMNePQ"
  ],
  "DSbAUt43MFok3V2pTSjhasYamC5py25KUKMA2iM5meme": [
    "FXxXAzw4BdNvhxr1eStEsHqnap8nRv3Cc5dXsyncg1Zx",
    "HATtXtW4853mNHQSgbYGBqT7wKzSLznkGHE7BPnx7Xev",
    "7puVfCSCr9331qCPZE7JB1MQ6DqRSB5QcLFdjopJQaiK"
  ],
  "DctASKD6qW71BYigqcLhQMhnNTiy4TRRVppAWFwSjvWk": [
    "CXtpUbEBv7HiYd1er4c7Acz7hV86SP2LDGXTp2fYwrm7",
    "9o4fjQSLuigW6JF83K9Eq7PHwLwxumnezq7qKPqKftS9",
    "GypM5DUWAbKNJXvaF9XPxTFTjbxcPryYrax3R3QaaQeF"
  ],
  "Djh4NtXSXGf7zCSRRoVfRaA6dxTy9Bmduyd8mu9wvqVn": [
    "AmtmFhMvcPdCdF9RvST3bzwfFGMg1mBwYvMRhUrqWQwG",
    "43ExkZGrYVgpwUfG3spGEfPmyzUawk5WimuGefRj4Wbc",
    "2hSrVvRNXyyEd4jKkHHjJcsppHwWCjr6MW3nzLCpsBs5"
  ],
  "ETEdKU8y9vBG5h5U4Kn4f19Cs5DrFbybgJirJx94fomo": [
    "85kRYWV1DKRSGzhdVrjP5BtxWDp6N4wUHEmVKSoYswfH",
    "GtoMQ2mqXCC1UzvS42QmRvnbNMo42WiFQKvjMkBL78nC",
    "8idTYaEYJHnzcUcYPv4gJP81ZbELVYmUY1fmyNBPiwr7"
  ],
  "EU5rmLBt9Pgiy73RR4oeHJVPpG3VhcpzMdJQQnroCMqB": [
    "4nMr6cTfXqUYtPeTkKqKZtU7F2MKYzBrU2MGRe8y9dUL",
    "DPE4htDP2cVSXVRrkrypo8Gkw4bLjc4sHCCv9EvhxheP",
    "HGPnKT4XNimteNWZeEKBWNH3iewuMJwcStziTv252CJ3"
  ],
  "EkUcG5AqLR2dCB2S7dGzXZzrRztmigmP6zDCgYGFfbn": [
    "21TAvEPEiogR7GDh4z3NVZTNQP9E5Up1az5Km6s9PSAf",
    "EvZUCnc4TEhNZXg2WxHZ4jWE8YQwmPk6h9ZPQXeNkAt2",
    "3PUT8jzRQ6QcGfoXYpUamfg3kMhirtB4zsecqand8a74"
  ],
  "EvC6CHS7jJpFFNDiNzPkvQgYmjJGGjEpaCA6ijsmCT5W": [
    "6VuBn4cAAG6Go9L3VH2mTuTiUMf1WaRLXFAtqVZoiix1",
    "2QDmvWpv5F2wRbmDR3NLhB46FkjQ4p46YAeMEVEj6tTa",
    "GDghsXYNxpDciQNH2ym5isT7yN2ApFp57uytjECR6oCU"
  ],
  "FEyB8iukkTxKY1cEpkw8kw1gVqJhBrESUwZwuKDGshit": [
    "3estVeLzb92iip1dBtLXYfAvPqwSPQfmZoyPC8g6UtP5",
    "2e3d4TFUFBYfRUND6WNbyhkfGmmQuKKnS2SLNoK1mCrh",
    "J44jaj72C7LRn1kfwwUuP3htsXjrZNyYWZtxZYNZpMvD"
  ],
  "FMFk8q2P5QApVSXEsfn9w95fCDhXpoZPtyvyPbPrJj2n": [
    "2paDkET7E3nAWfgSzUhoW2Qx7iigmNUwCDqjWQuLj3Uf",
    "CVuRcYhJQLqEcH6HsSvR7uVuRBipoQZP61j7svXDpF6k",
    "HgbWCbX7mNg4b3KdwhpVmgrjbXTxPoxZKye5dQ2ZC82o"
  ],
  "FqgJXppVANUk8evrRVqZeAx2WvqeCie9QNkRWCkT938W": [
    "GwQSiQmxRnWugPVjTjRHBTKKjnDV8y8g8FAWwmnFrYGQ",
    "7KokCyJDqJzUiro5hpGVkcdF4VCUeJvHu6gG5Nbi2Kzy",
    "77rN7EMZcrMXsBsTLGJ5GroN9nz2Zk8b7gG7Hodnqvwv"
  ],
  "FsHW5pW6exYswWTDa6WxFtrHWmykdsRUbqwzLHyyjHQy": [
    "3pwA3hetPEReEtfbkcHSNMEiTx11BCQZ5hPoHCmf1t6o",
    "9HQcyFALnJmkFDLpiZYFMC6HAJeqQWaf2CYdJfsztbzJ",
    "HLyedXUZh7sX7SGEB2rqY4JhXph7kbtSciGmH12Dipc6"
  ],
  "G5kJbkRzpCm5NDffkv7MrPTSaQdy3M7AQuTubSpy29u": [
    "6nQmgTiJ3yYNYEtnArydNb5k5pn17JFvsQhqHWgXEa5K",
    "3JjsKEgeA3QXtmUG8XHUfW3QNZun9XcaaVPYyH9NTMGw",
    "BheWwRGh1B1oMh5VdCg1XfqWCv8SnWmfQkmVq9zp33AU"
  ],
  "G9E3cBg65gg13k6kRUQNUvDpP6As9xKiuFr5yau59Qv6": [
    "3DCZveahYRK4pwvkUjq25b8bhjqB94DXuaUUJ6AmyQws",
    "5Qe21jYJY78p4J5Tq2iwwTCrXj31wXhGNZ7T2427ZDmD",
    "38GMbCMDiwZmhEyHU7K83fjnRYTrdujVD4TH1aujSUn8"
  ],
  "GKQ7Qc5P95KATFcqNS5pXgr8rbrANF3aLTALtJnrxtVw": [
    "Gn5V3DWi8xeSzHAGcXbhNZsTTrKCE6bjAD9wVa7WgH9V",
    "Hby8UxqtRLWnLyMX2RCw57gAx85Fn1tTX1WhMAdTaTUU",
    "44h3a3aTQD6YDCz6wv8KHbKsqYmR3tjJhaF7fcFRVj2V"
  ],
  "GaVLecA4YgNUQKTdZVC3EYTtaMVzcy5rbL1FukzsB7nQ": [
    "58w4arprxVjbYxQTgYCueMDFAbQTNPpmfWdmymfFwb2i",
    "GoWkAU4dC4XtyvoworVE5uzdfLpoHwQXDSrpMPFpKeGp",
    "2wMmpPiCuAPJFpse9vPiyty9rzzKRSFdEouLmBnH35KX"
  ],
  "GkyfUVvrGkNz4mUHbubv1qKrLSw2ZjSjqFcFf9L82gq6": [
    "2xyjiosYjB4NyygpN1mEr4uLgx2c8uXxYs1AwTZueUqy",
    "7ABrrg9do3VsDyotLGy9KL9QoSKYv34t1fWCHp4qA57k",
    "EHTH1qju4zWRHj94iWiSbCJuS3hvjF3xjwV3vC4tdaTo"
  ],
  "GxQgMpqAm4Wa7uYBvfsLK8oZxYtqyygMoxjySMkHAcsq": [
    "292ZN3VR5pP2WtWtPGAA3JdszwC51MX828o1pTFSF1hD",
    "2ao1QjQyVgRFxJYbjL6EFmRfwyXLoFrzZUBpb9HMrN4v",
    "6idqmf2eZdvC6oxwJkTcWDAJJH5dPHE6GCK5mvqgpgDP"
  ],
  "H2Vw9BweySm39FS5KjzpvGKNdg197gTpGTWbypKvmeme": [
    "7d533ABYRnKZ66Nf2PXK1KD1CkRVnH3oj9k1crUGFZhS",
    "6B5yTAdo9WzYgUiuesfeunk6Viib99S2uNFYXZDnU4db",
    "9CNf4CrNC1qfoY5qRowjErHrncEkGdPEEaKnqUwWweiH"
  ],
  "H4zGLJeJfvUYpgEt8W55NnttEcDxmwyd7ohbf1LEPzb9": [
    "BqBhNedEdCBGoQ1GuVDBYg5EehB6n1PT7UQc24D3LHXu",
    "2ntafd9BFoFT9LeLhQB6iLePv7AmjuLe6Wr3mrUbKdTc",
    "AuHTwmik283uZzsRSsTKCwkRNdAkSY8FABnGrcStNbeG"
  ],
  "H56VjveGEaHRwZQUjWk5yV8qSEzhosvQfLYMEVo52HtT": [
    "DPzuAhG5fVFWL6RJ8AcfPX8eB26Zpd5Uto5nuh7H7tma",
    "5haKLnQPbJV5L3LfEGSjXAbKQpzPgPfMWcVd2AsNVqgg",
    "GHQ8SaghuKkzB4uq1iL2rNbzsw39XaWeQN7uUqHxwPXq"
  ],
  "HCxV7kMjWHuRQVbjUGvCCjD4Fy4n5FKEPtWGMzWecR1j": [
    "DVB2QBQHxdPJtapgJ1E3tKTDJJDUkh3cB4iqgaTcnPcy",
    "DfUFio9MHWGb5jG3M57JbFJ4wNSEnse78GTNJvcdLmwF",
    "Dcw1C9kKwy6unAuWwCppCn54CVi6aRoei3XaSRG2EG7K"
  ],
  "Hevvn81e8TEAagdJY5fzGJAZVqQs3BtQkRJGCaGLcUoS": [
    "7wAW1qQX6aoDF6QobAmryYoyQtmVRbUKJ5rytmDy5nVm",
    "G9pKhpZiz86ogMytb83bX4F6Vv9DbdgcXJi2TTr3kp4d",
    "8KZaxRXE94vGt5W1jNU2c7uWR5U6vfdJF4dkkR7NbpxU"
  ],
  "J2VS2zbd5TBU31MVQSzrUcpcELPi8avbkvqQeZN135Uo": [
    "DfMcpq1yZp4NhHs5bYDJQmS7uFHFQtsBmLs2fMEMgiPt",
    "APvNfX1iJeHvrvDALtsWG9gB6Zr21chDzeGsm1cUZt8d",
    "5YrdaNN4KLxbXMNLQmLWgfjKXw4fm8ptxtXkq9eCZEQr"
  ],
  "J8fuqZHfFC9VowBpbSj6NGxgQTeb88czVdSCVqo52Hp5": [
    "ZVb2StEypx1ucjb8pC4HoRo18NVuiyWtK7i4wKknVno",
    "Ha1jXPsqyBHyDJj9VByHAZcCdgMeDeAdCvCYe49M4wZT",
    "43bb8EJjU6eZuaQzMHDf3C6B2S6YkLiYMN6r1rq3E87U"
  ],
  "JDsjxVZJJiGJBZAEQ4vtKiFxH1Qswqgwe7dEscrjtpay": [
    "CJcsyHi1MVDQLxMqfHtBVDou8WZUepNzjsyELPHyXYDF",
    "Axsp3E7QTjjr6LwgdKFV4Feicz8ytmvPjKqP99A2dxcy",
    "HoXpENizcpc6NQEySdgpiaftQy51XZpFivsJpP9DKHDx"
  ],
  "NEW26Q9axxWJwhjbmwd4m1VYzim98MkmNevkdFknEGW": [
    "Cp6mBGJU3sZpTzYAeNGYKWcowf9xub1btHnAxsuKjWTZ",
    "5unKUTfnacKBzvg4YBq9JnZHYJ6NH7w4nnQ7m7khHtFy",
    "9e5ygBs2pJ44vTnzziutUh2Zzz7i2cqNpsBsmfNWestB"
  ],
  "NEW2SaM1utjkVU7hs6DQe9YGjhpvUyHZ2k5B5y4TooE": [
    "AUSULBLKUA9hoaNdcka9zBET4Ur24ETecEJzhPHnniNY",
    "5kPDWww4jqUWTGyns4uUnGDuHntnFPuP5bSuqirehiqy",
    "GavaryDYd932wtTQCKk8pKGHu4p4o3uaXJLJScGNveYo"
  ],
  "NEW37tshbEuVKPZ6et9SDoMpumEy1PfQpX55Vcr8fUL": [
    "H1LmPxj75gcb5FQMw3pZUy7XC4u8ieii6Txh6iYFjw1M",
    "D9jDwi722ddKsFSXPcjqFhRHWWGAYerFvAUpH9CuTf5t",
    "GdrALTYQcmcRcBMa2yhh3c8FiJrQDGc4Rn2Nwo1JD4NF"
  ],
  "NEW3YmtPAibGKjvWrSkr3qjviBx573uE2UfUGyXTjxb": [
    "ESSByMjPVepwnHrhdiR6rXKiF9MFhegJrv7CciAkvuya",
    "6ow1gmmExhq7WP5rLJqxvuG7GkYo4tZmpX1yxXKwbMHf",
    "6p7EF6xKNnZktsnKbgNx3zyesLTyvRvya8rhLJKd97BK"
  ],
  "NEW4BGX4XHGao8wWKNjZeyEs3VGKbySjqP9dvNPqr9x": [
    "BkWocMEz1XYY6sNBHB8btSAADF9BnUrE9h11QhsVn2ra",
    "5Dx6j1vjyuHSP4FkYjGxMXSwqDvmwxWWVcJrsb43F2jB",
    "4PWhsH2sZ2terb444L8cXQbTHnkLshKHLW7Zfh9y6qt1"
  ],
  "NEW4QETGHhE7iNPHf7VyWPEWTonnuBUhasDh9SKwapC": [
    "BV9yfe21sa28eCdqk6PASB6zW3QorBk9t2tGaAAChVQa",
    "578cap1UxGMUofonbNSxLWxV4tC64CFf9qcSusw1pEA3",
    "2euHnjt34WkDdPmdrAuGaMthDfhRymsp2HA7oLiiDjBf"
  ],
  "NEW5e3ziHTcE4mxzzjaXzV2hTjiLsS3J4LtEC2yPYqD": [
    "HrgqhU4m334m6aHNVbd5nUmcfmbigKFquhy4X3WxzRLU",
    "Bct2sT3JYGPjRLwEzttLAFZo6RQuoFM9gL4tYfiCgn3q",
    "3p2Ca16JCCkeTzjEMzu3roJr6xopegwVQXNgHakFUZVf"
  ],
  "NEW9UnjYDRHCmvnAjJh94Lwq5bMuWYKHth59HnzRFUN": [
    "HrmxbwkGENmsTY3e4XWDG38Vg43fQjrn3KogqCSQKhUB",
    "BHz9sd1V8dw9ruu7V6gpSUToXxyy6kvygWBRHWHR6G8",
    "9Dsm8powMZgR1dxrY7pxP9eRgeJ7F2UpMtmqLy2UggBS"
  ],
  "NEW9aNpxt8ho3iXJ4AwLtQX2bH398FU1MfyZHsn8zyj": [
    "3Kcsg14zMFHF582t6v42j5nPFELusn91mftL7ooQQkuC",
    "DxkmeHRS1hNfhxG4Ek7A4UteDExvdFE97f1NjMfJCNgN",
    "DN4LAmksgDSsNxnxdHFR1X2TyzU48X8RtrXx5t8LMNXr"
  ],
  "NEWAPZMmNsrKakR5q5T6hcjtNHYru6v5ypRgUYwzFux": [
    "EmnNNyaUAm96FwEuATmfeLUxyMkQhoMqd3RTGmKVdSdV",
    "8XJKitUxFCd9tPsU19xAYbVZGju1gqM6yrE65UudXBKJ",
    "7SVUGS957KWkjxfJmVpEDN7dqwAshfbiq2USNLumWxuw"
  ],
  "NEWAWFZgJz6jXcAscP4jPh8C6pQa7K2H1L5FEeX7PGX": [
    "FPn9KpLPHGrWaHMNGv3w5XZ91W81sNhgCdozyPQxNUK3",
    "DCPRHoKTdtr77vfc5eHk4HvujdyF23151ZSp4kyPKYGm",
    "2wSrfKLSrj3bDkoiPn4EUbVyM2ys5QeerWj9fWFGGPFm"
  ],
  "NEWBMygzxi5CUTr8WVHkBxao7PFmWVdTM6E1jENyasC": [
    "PhGerLgeaN3sKRm9MhG7HjtCCBXzsg2SJfV6WcvVMJX",
    "2gCMFbMDTTfjS5zEHZGiV17vDTqtnKkp1Qx2nDgo9xD6",
    "G6EWPxsqzP3sVDz4c5oYd5zrhJQom5p8xJiPHsHh96vF"
  ],
  "NEWCpKAD5s9CSy8uZ7DD94m4fLQiQ4ncR5ZaoNK6CyF": [
    "95A73UNwSrWo6czu4ndg7jUMfn4vS6dDffkSzW8nkegF",
    "Dw3zSrdSrLkaVJiKkAtEeaLARYpVNhKoLj3sBX8Bj91L",
    "GvpXp3eZVqz4XeD6M935xkJcBgWJkvycBQwo4u71tE34"
  ],
  "NEWEJNjHdAtRS5uByHBdyNZsahwZCBhser5ZskPZp5X": [
    "HiCNFy2JwHN2F51bEjiC3eVmZRUR16pBq8ggZyc8fx8g",
    "A6FLamiEsdg8cr2DjHbyeMDwZ6P4vViVAgMpniHzs92K",
    "3Cph7GCRAB6UTGJqmKtoQv2BEnrXwMrVjhsrh6sqDZqs"
  ],
  "NEWGVK2U4k8WGfJVz61JFMqAb2t8AGgns7hWMtVDCeb": [
    "CsqRiE6WNhQRKu2dE46TrvSYnKuSGg8V9HZiCsrkJAcC",
    "Ayc9RPpbbZrvmub8c8mU7UbU1PhyCFFMeqXxewCucuZM",
    "DnDUYF434WkAcRcj5K7eELso7tGJbPVhxgbLHDyJ9wEg"
  ],
  "NEWJi91i9erMbuwwzVgcbEXNXxy3EuBZrSr448g2ini": [
    "CSoQEgm4HZXf74LYDbrtVre35ymCKMLpXoEuY6oMUSFW",
    "4a3u4D7CyzhZiVrKPWmrEms473mb2UUdv4yeyqpkzYQZ",
    "Hu9KX9iEXkBcttKpvPoujsGzx7yXTFWBE6S5a17inAFM"
  ],
  "NEWKQPMZGxpb84ZRduxhCVEuPrRk4WztCJYieRAddNJ": [
    "6HVNcSPCVqxKsVe6HGUeyJ3pTZJPxC3KRyg9N3esfS5Q",
    "HVBYcPNHkrjGkriMj1YmgD64X7mYiD28igx6C9CuzJXL",
    "5Mv1739z3ANZUSZPf5RQ3zzQPXCbtjUFXnkrRuA4oztb"
  ],
  "NEWNaYSnx2yDtXxnzVPX7doZZhcybYw8pWbMUCnfZsm": [
    "6SprMNWNha6T8Pqq4DqSaJUGn4Pa1N6vPYq2usiqit9c",
    "4Kf7VaBgethek3Qb48Prcpr4izyZwUefFmm8MMBStrhA",
    "AiBS6oNBhmLpM2jQVX9bRsV2epcnvBwbzRR5esBngW2K"
  ],
  "NEWPCTezwtQ1DhUwq4UfF7Bu7eXvACC4zfVrdQ6fXkc": [
    "F8bVMeSf2zVBEVXaxfSqxuTnwuLvfbGgjch35pBd4K3g",
    "9CrD5BbFhEjEyuTqCREBQyHkP7KeVkFuiFR8y9mad1ZM",
    "EWe995JYsEqL6RSZztrNU4zKEeT9KiMyqtHGWLq4x8Un"
  ],
  "NEWQDwoNjyEyAZNv9Uws4qivJJq3W1eDQojrzYy6SaK": [
    "FZd3D3iiZZ7migu8h2H2VC47MVs2CcADNmAoTm3sJ2v8",
    "A5oFfpxigfLUyXbGQusPR4xHYAMZeP9rKPeffiQJubRw",
    "F7tTQPvZwWnAYkKfBnbF8EZuahk765zJH5VjdUwatei6"
  ],
  "NEWQas51g4CfaaQTtpFUwi6duPayV8HmZHVD8j9SGut": [
    "FqKPWrhqPcMwZMy1kpsDNFhxXVUdzdGaFMohtZmum3no",
    "J7Rz41f6NkPo62wCspp6m488jTi6wtwen8UWDaC11ZyC",
    "GnNXkaZBEaipkUd56mY9VMmWjca5PRuhBEVARe6DopJy"
  ],
  "NEWQgSc4YfcakL1z5Myg9cr5yFbDNMGtdoDP4baEXaa": [
    "9Gd8xrsgGYBci6DPdRLfh9ndfSCFVd9vD7mfctpYXByJ",
    "4Z2sbvwGFLZEGUxQoYUVD95CwgN4jTyRhSeqxx6XnP7p",
    "FEU5rDyh62KeZ26SHc9u3uELWK6HxpeGcGDCkUjymDCJ"
  ],
  "NEWQp3zonNmxr1vNedNvYV7pSPcDLo1LhQsVYEbxJS1": [
    "GXkFGrfDDgHqpyRP7vjYrHaaKFMdbWFvTA1oQGk1Dz6L",
    "HgL3UPKtZEAHsz6LeN5xVmRW8qWiHeXg5KpFYeBtNMr2",
    "7ebsbhFkjzj8s3t6kJkbquRkronbpazp4tVcR7464qDK"
  ],
  "NEWR1KpnuYevS3x55wd3rspaHZLgNeepNSas81w5tdj": [
    "B7kLRtgatVjV7aLFEJSkvmzqut1XxdLfEMWSYKuwXmqN",
    "HU5x5boQS5dJyeFpGxUekyc8UcnVJ883T7K6Xi6KRF9C",
    "8p4MLFGv5vsTtA1LRuwwQx9cL36ZoYriUjKa5ZfiogGT"
  ],
  "NEWRr3TdMWkMM8MDWLtXFKnNV7gDwi1LwnmcD1RnUv2": [
    "7uih1V1zenvfqukPxVUvheNT8r6g3xYYCyrtL3y4onDZ",
    "gfnj6uDALPDJi4ozgPxK97H8c8SoPwt73kYkPhGatjL",
    "2QYD7LnbipEpVDssbHL5UF1figNg4NxhhoNrbPNRcd3s"
  ],
  "NEWS5aJfYQMM6Tyg4FFF3XaFEZM431yWU69JPk5xeeV": [
    "8Jy4ySF3oGqP3BRHiBhuFHjANWYu3hUVqszo7cwZE8rn",
    "2nRSZRdyK8azZRUa9F8hAoYKjgytyWeCMygACik646Wf",
    "2PugzEDuqAdnaMsPYdLEBXfMPc6gDdtAjZ77VtWnuagF"
  ],
  "NEWSFkMK8hxDoArt8E3EXEuvhvTSj7cCXRi5VFSE3sm": [
    "F837JZzKjFY73YNzJjimAzuf8Zcfqg4tr4HHK2C44ynh",
    "4349exXJjy8cVPaRBuRLcAQptpUxkANDEya8D9kGjCx1",
    "ANAupYmWkiPCJXcNjMQ7NfPKkwY7vdTGq6eSwjminNbi"
  ],
  "NEWT8sbx6DgtEbSznoxGE3ybZzC1gf6rWQS3rrLFyZn": [
    "4KrVLfTwAuRGyxdh8XEAq3JTduHj4sT2Ykx66sBnegeS",
    "5CBjoDcnbx1r33ZQ7oy4XZx4SoQcyk7ajcN9vm6pzVP1",
    "VRHUHh11EmeMQztNWwawjSdCrN3PB5XaMumeUSRiEx3"
  ],
  "NEWTGdHFza4m1TWgqTMcHKjeRhigdf1Nka9gYJAid79": [
    "Fq2TC61aFFBqAciBA2igw4EbmRczvPudYfz3TtN1KQEp",
    "82bXZRTLPmQbYKwvdBC5sDJmExGxkUeSrxHvz9AWGQZ3",
    "Hr2i3Qr7cUfbHJq8ZA3QcisrPvF84tWjrCQzdZMTPQXm"
  ],
  "NEWTJt1hESGNJMW4qHZ8fXH7dvoBVzv4S48F4jnPQvH": [
    "59KYAu1Hn7A1fmupSdANK9fKVXQJU1iLLZtKfoK8BwV4",
    "HXgq4px5dFXiPcW3zTwVJUnP6fqdwhFpEvVYvz4FgndA",
    "8MyEgHLFtHNVU5drechyRB29HwDzekUaELSxtxLjuQuj"
  ],
  "NEWTiMfkRonbTmPK7UitqomAU8eJPj21SvyDC5v36Mw": [
    "3UySBhwj8R9SSusGvmPJC7RkdJRFfSqnjCY78f6inT9i",
    "DWp4r4nLcLkAEALZZ8m52PHY46irEEiBkXv9v4Xg4FsF",
    "7sheNvei3MEQUACS92vV7aNfUZf94EoHxZdqHjzg38en"
  ],
  "NEWV5dNBZyeVx9Mg1usVNGzi6oK1wiAX2rA2P7fRnLp": [
    "CQa2UFKdnfq1w4v4LEyE3ZJK7ozBZFFDT1UMMt1cDutw",
    "3iPYc2E1a21v1Df2yzKzHuRWhzXrRxcLsnKrmNt7in6j",
    "5QxcDEXVmAGBz5XyH2EsDeGbhK32FiM1Xb73xodAdnUm"
  ],
  "NEWVGbnXssBKdKU21R9ZLao2KgXoUWNQctsDpnrfX4g": [
    "4aP9xef8dhV4nxd4WfK9gh6mReKDDq3qEDoYUpAjQMfU",
    "8YgFTRzoszrshfRiGtnreW8sPwz9EGcaKNDyZ7RTsK8x",
    "HDEqELqVLBHJNsnkuWXvaBzUMB6CKxBqGg6r7H5R71KL"
  ],
  "NEWWLAeiTjoG63NiQfVXbRsXEw5rpanNFLkqoHvg9UA": [
    "91eNNcorgg6vMQ6c9SHNmC2sjWgTgireosTiBaK7ccw9",
    "Fj4xTzd4UVo8p1u1bERhh3NhswM7d98NF1ws9ASrFVzR",
    "Hj3ivCmeDoY6ud3RocwNSpUY1kPwRtcUax9sT3a2MfDs"
  ],
  "NEWXmqjwoboKrCFZL6xkSgf7Gzx4XMKZjcia9W5Tjqv": [
    "4xLidvKGPBRSWB84pYGvX2ukLbXVUedabXwnsMeDBp4e",
    "5DvrMr2BQAoutBpZJHYEgtiKzWnd1jsi5XQ9898S8RQF",
    "88yvchsaYr6JA8MLmT4992foRB8WKxmeuZaciYLDcX4v"
  ],
  "NEWdssgVRT657CidRCBY6KZYJdtRRt9GLxJyHrKjM1m": [
    "EvsUrppqaJy7kYm4R5BMkSBikAHSRpFWvTdCmTbwhhAE",
    "AJiCAXBd5bcBZcU41FJn7niXxBUoZpMbZ5TdEq6eJPqJ",
    "4xL1p8NKLmRQ7gMa7UoyKY2iWG8xNwaTcLmzesS6fjQC"
  ],
  "NEWeZ1whhLkEaMvMTkg4YtePPNNnoW5NdrgwYuMifqV": [
    "GzQ1LsUSKeXdyPG99F5zjk73e9QiLydwU8ciV6LYds5C",
    "28BVsK3JAeFBRLnquerU8hzmAmjHdKirrfoB5sx1dmD6",
    "3575SuYk8D9TDRNDgGygTkN78nuBzS5QmLw4YcE6vGW1"
  ],
  "NEWoxojPTc9DnVLZH17BMoDQ6xxDX9AXySpTCB1a4qi": [
    "AyB3ZSFXeLuPDgKo4FLkYVFyfcs7qA8ibxkZfLwqLZuJ",
    "8q56iPNRmdifJLPpHYcuTmZFfb8pLzTgtaEkoxh9onkL",
    "DsTYJ7nqBTGypFtunEXftFKTUogMogCVjVp2cmuXpYL2"
  ],
  "NEWuYQyP7FMNEq3bi3wamBvtLAdAqZAVtraWbV6pJWt": [
    "BGUD4YSk56KaRiN6tR7DTMoC88bFV8tvazvi9nkxUNLp",
    "DvkvLywMz8dKZpHSpRpxvhLz6jh4qgAu8kJhjKm2cgat",
    "A8PLLotqVACTnopJ4jqijRg5anWvaYd9kB6Kpuw8ycnd"
  ],
  "NEWzcNHkNpVHxZ8c1MAvvayNo39G7sY9KvQPX281dnY": [
    "Cc2HwzZxovJwvRa9MK2zdiqohm5QfMJUWwdEqrVshue4",
    "H48C5SL6odcY26Ff5k5FSuY7TSqbiMzGgiTyKNpw1fDV",
    "CdDagvyBj58cyX7nCfe9mKXCwp8wcfDQ9y9YtrUvwj75"
  ],
  "fEbiuDdZZ1QaWYpJFPqk23ZkaRnAyHg4aivhrCTshit": [
    "7D3eqXsQSrvetnUMkE3K353QCvYcXySrmNuZVfzSJ6TJ",
    "7W8neJxbecxwMmVf33ebtzgLR44FgdK4EsQhQPhtbKH3",
    "141EzfMwoHLs2oo6mkvNtvkqaSn4HZ3p4o9J8GgddpAT"
  ],
  "jYveFBTJPUVrmoQUfyQQXHHfpPYhRGyzSCnGCg7h4bk": [
    "Ew8NJH1eok2EwXaKwkrXEZTdmxdt3yzgLdrZfGM3aEVJ",
    "6ZcQz8uF7gEkfwRYeRDRPhmhTo9dHjB7LTerdduZ2XKd",
    "DZ8D41inqopzJeBSsFx3H9fJmDng2NTJ5PAZ6jQFJgyV"
  ]
};
